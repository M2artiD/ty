# @failureMode fail-closed
"""One isolated worker per send. No archive member is extracted to disk."""
import base64
import io
import json
import os
import re
import stat
import struct
import sys
import unicodedata
import zipfile
from pathlib import PurePosixPath

MIB = 1024 ** 2
IMAGE_FORMATS = {'.jpg': 'JPEG', '.jpeg': 'JPEG', '.png': 'PNG', '.webp': 'WEBP'}
TEXT_TYPES = set(('txt md markdown csv tsv json jsonl yaml yml toml xml html htm css scss less '
                  'js jsx ts tsx mjs cjs vue svelte py ipynb java kt go rs rb php c cc cpp h hpp cs '
                  'swift sql sh bash ps1 bat cmd r lua tex log ini conf cfg diff patch rst svg').split())
SENSITIVE = re.compile(
    r'-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----|\b(?:sk-|gh[opsu]_|github_pat_|xox[baprs]-|AKIA|AIza)[\w-]{10,}'
    r'|\beyJ[\w-]{8,}\.[\w-]{8,}\.[\w-]{8,}|\bbearer\s+[a-z0-9_.+/=-]{12,}'
    r'|(?:api[_ -]?key|(?:access[_ -]?|refresh[_ -]?)?token|password|secret|authorization|cookie)'
    r'["\']?\s*[:=]\s*["\']?[^\s"\'$<>{}]{4,}|https?://[^/\s:@]+:[^/\s@]+@', re.I)
PRIVATE_NAME = re.compile(
    r'\.env|id_(?:rsa|dsa|ecdsa|ed25519)|credentials?|secrets?|cookie'
    r'|accounts\.json|auth\.json|token.*\.json|^\.netrc$|^\.npmrc$|\.(?:pem|pfx|p12|key|kdbx|jks)\b'
    r'|^(?:api|api[_-]?keys?|passwords?|shell[-_]history|tokens?)\.(?:txt|log|json|csv)$', re.I)


class Rejected(Exception):
    pass


def limit_memory():
    # Contain allocation spikes in native PDF/image decoders, independently of the Node timeout.
    cap = 512 * MIB
    if os.name == 'nt':
        import ctypes as c
        from ctypes import wintypes as w

        class JobLimits(c.Structure):
            # JOBOBJECT_EXTENDED_LIMIT_INFORMATION (basic limits, counters, memory limits).
            _fields_ = [
                ('cpu', c.c_longlong * 2), ('flags', w.DWORD), ('working_set', c.c_size_t * 2),
                ('active', w.DWORD), ('affinity', c.c_size_t), ('priority', w.DWORD),
                ('scheduling', w.DWORD), ('counters', c.c_ulonglong * 6),
                ('process_memory', c.c_size_t), ('remaining', c.c_size_t * 3),
            ]

        kernel = c.WinDLL('kernel32')
        kernel.CreateJobObjectW.restype = w.HANDLE
        kernel.SetInformationJobObject.argtypes = [w.HANDLE, c.c_int, c.c_void_p, w.DWORD]
        kernel.AssignProcessToJobObject.argtypes = [w.HANDLE, w.HANDLE]
        job = kernel.CreateJobObjectW(None, None)
        limits = JobLimits(flags=0x100, process_memory=cap)
        if not (job and kernel.SetInformationJobObject(job, 9, c.byref(limits), c.sizeof(limits))
                and kernel.AssignProcessToJobObject(job, -1)):
            raise Rejected('limit')
    elif sys.platform.startswith('linux'):
        import resource
        soft, hard = resource.getrlimit(resource.RLIMIT_AS)
        resource.setrlimit(resource.RLIMIT_AS, (min(x for x in (soft, hard, cap) if x > 0), hard))


def check_name(name):
    normalized = unicodedata.normalize('NFKC', name)
    if (not normalized or len(normalized) > 180 or normalized.endswith((' ', '.'))
            or re.search(r'[\x00-\x1f\x7f-\x9f\\/:*?"<>|\u200b-\u200f\u202a-\u202e\u2066-\u2069]', normalized)
            or re.match(r'^(?:con|nul|aux|prn|com\d|lpt\d)(?:\.|$)', normalized, re.I)):
        raise Rejected('path')
    if PRIVATE_NAME.search(normalized) or SENSITIVE.search(normalized):
        raise Rejected('private')


def kind(name):
    path = PurePosixPath(name)
    ext = path.suffix.lower()
    if ext in IMAGE_FORMATS:
        return 'image'
    if ext == '.pdf':
        return 'pdf'
    if ext == '.zip':
        return 'archive'
    if ext[1:] in TEXT_TYPES or path.name.lower() in ('readme', 'license', 'dockerfile', 'makefile'):
        return 'text'
    return None


def clean_text(text):
    if SENSITIVE.search(text):
        raise Rejected('private')
    if '\0' in text:
        raise Rejected('text')
    return re.sub(r'[\x01-\x08\x0b-\x0c\x0e-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]', '', text).strip()


def check_archive(data):
    # Bound central-directory allocation before zipfile constructs any ZipInfo objects.
    pos = data.rfind(b'PK\x05\x06', max(0, len(data) - 65557))
    if pos < 0 or len(data) - pos < 22:
        raise Rejected('zip')
    disk, start, here, count, size, offset, comment = struct.unpack_from('<4H2LH', data, pos + 4)
    if (disk or start or count != here or count > 128 or size > MIB
            or offset + size != pos or pos + 22 + comment != len(data)):
        raise Rejected('zip')


class Document:
    def __init__(self, output, limit, images):
        self.output = output
        self.limit = limit
        self.max_images = images
        self.truncated = False
        self.parts = []

    def add_text(self, name, body):
        if not body:
            return
        framed = ('\n\n[' + name + ']\n' + body).encode('utf-16-le')
        if len(framed) > self.limit * 2:
            self.truncated = True
            framed = framed[:self.limit * 2]
        self.limit -= len(framed) // 2
        if framed:
            self.parts.append(framed.decode('utf-16-le', errors='ignore'))

    def picture(self, name, image, expected):
        if len(self.output['images']) >= self.max_images:
            self.truncated = True
            return '图片数量超限'
        try:
            from PIL import Image, ImageOps
        except ImportError:
            raise Rejected('image')
        Image.MAX_IMAGE_PIXELS = 25_000_000
        with Image.open(io.BytesIO(image), formats=[expected]) as source:
            if source.width * source.height > Image.MAX_IMAGE_PIXELS:
                raise Rejected('pixels')
            if getattr(source, 'is_animated', False):
                self.truncated = True
            source.thumbnail((1600, 1600))
            oriented = ImageOps.exif_transpose(source)
            # Rebuild on a fresh canvas to discard EXIF, location, trailing bytes and metadata.
            canvas = Image.new('RGB', oriented.size, 'white')
            rgba = oriented.convert('RGBA')
            canvas.paste(rgba, mask=rgba.getchannel('A'))
            attempts = [('JPEG', 88), ('JPEG', 70), ('JPEG', 60)]
            if expected != 'JPEG':
                attempts.insert(0, ('PNG', 0))
            for fmt, quality in attempts:
                if quality == 60:
                    canvas.thumbnail((1024, 1024))
                stream = io.BytesIO()
                canvas.save(stream, format=fmt, quality=quality)
                if stream.tell() <= 768 * 1024:
                    break
            else:
                raise Rejected('limit')
            self.output['images'].append(dict(
                name=name, mime='image/' + fmt.lower(),
                data=base64.b64encode(stream.getvalue()).decode('ascii')))
            return f'{canvas.width} × {canvas.height} 像素'

    def pdf(self, name, data):
        if b'%PDF-' not in data[:1024]:
            raise Rejected('invalid')
        try:
            import pymupdf
        except ImportError:
            raise Rejected('pdf')
        pymupdf.TOOLS.mupdf_display_errors(False)
        pymupdf.TOOLS.mupdf_display_warnings(False)
        scans = 0
        with pymupdf.open(filetype='pdf', stream=data) as doc:
            if not doc.is_pdf or doc.page_count < 1:
                raise Rejected('invalid')
            if doc.needs_pass or doc.is_encrypted or doc.metadata.get('encryption'):
                raise Rejected('locked')
            if doc.embfile_count():
                raise Rejected('invalid')
            if doc.page_count > 80:
                self.truncated = True
            for index in range(min(doc.page_count, 80)):
                if self.limit <= 0:
                    self.truncated = True
                    break
                page = doc[index]
                text = clean_text(page.get_text('text', sort=True))
                title = f'{name} · 第 {index + 1} 页'
                if text:
                    self.add_text(title, text)
                elif len(self.output['images']) < self.max_images:
                    scale = min(2.0, 1600 / max(page.rect.width, page.rect.height))
                    pix = page.get_pixmap(matrix=pymupdf.Matrix(scale, scale), alpha=False, annots=False)
                    self.picture(title, pix.tobytes('png'), 'PNG')
                    scans += 1
                else:
                    self.truncated = True
            return f'{doc.page_count} 页' + (f' · 扫描图 {scans} 张' if scans else '')

    def read(self, name, data, file_kind):
        if file_kind == 'text':
            try:
                text = clean_text(data.decode('utf-8-sig'))
            except UnicodeError:
                raise Rejected('text')
            self.add_text(name, text)
            return f'UTF-8 · {len(text)} 字'
        if file_kind == 'image':
            return self.picture(name, data, IMAGE_FORMATS[PurePosixPath(name).suffix.lower()])
        if file_kind == 'pdf':
            return self.pdf(name, data)
        if file_kind == 'archive':
            return self.archive(name, data)
        raise Rejected('type')

    def archive(self, name, data):
        check_archive(data)
        with zipfile.ZipFile(io.BytesIO(data)) as archive:
            if len(archive.filelist) > 128:
                raise Rejected('zip')
            seen, allowed = set(), []
            for entry in archive.infolist():
                member = entry.filename
                if (entry.orig_filename != member or len(member) > 300
                        or stat.S_IFMT(entry.external_attr >> 16) not in (0, stat.S_IFREG, stat.S_IFDIR)
                        or entry.external_attr & 0x400):
                    raise Rejected('path')
                parts = member.removesuffix('/').split('/')
                for part in parts:
                    check_name(part)
                key = unicodedata.normalize('NFKC', member).casefold().rstrip('/')
                if key in seen:
                    raise Rejected('path')
                seen.add(key)
                ext = PurePosixPath(member).suffix.lower()
                self.output['expanded'] += entry.file_size
                if (entry.flag_bits & 1 or entry.compress_type not in (zipfile.ZIP_STORED, zipfile.ZIP_DEFLATED)
                        or ext in ('.zip','.7z','.rar','.tar','.gz','.bz2','.xz','.tgz','.jar')
                        or entry.file_size > 16 * MIB or self.output['expanded'] > 32 * MIB
                        or entry.file_size > max(MIB, entry.compress_size * 200)):
                    raise Rejected('zip')
                if (not entry.is_dir() and entry.file_size and kind(member)
                        and not any(p.startswith('.') or p == '__MACOSX' for p in parts)):
                    allowed.append(entry)
            loaded = 0
            for entry in allowed:
                before = (len(self.parts), len(self.output['images']))
                raw = archive.read(entry)
                if raw.startswith(b'PK\x03\x04') or len(raw) != entry.file_size:
                    raise Rejected('zip')
                self.read(name + ' / ' + entry.filename, raw, kind(entry.filename))
                loaded += before != (len(self.parts), len(self.output['images']))
            return f'共 {len(seen)} 项 · 读取 {loaded} 个文件'


def parse(files):
    result = dict(images=[], files=[], expanded=0)
    chunks, remaining = [], 24000
    for index, file in enumerate(files):
        name = file['name']
        check_name(name)
        if name.startswith('.'):
            raise Rejected('private')
        data = base64.b64decode(file['data'], validate=True)
        file_kind = kind(name)
        rest = files[index+1:]
        reserved = sum(kind(f['name']) in ('image', 'pdf', 'archive') for f in rest)
        allowance = remaining // (len(rest) + 1)
        doc = Document(result, allowance, 8 - reserved)
        before = len(result['images'])
        summary = doc.read(name, data, file_kind)
        if not doc.parts and before == len(result['images']):
            raise Rejected('empty')
        if doc.truncated:
            summary += ' · 已截断'
        chunks.extend(doc.parts)
        remaining -= allowance - doc.limit
        result['files'].append(dict(name=name, size=len(data), kind=file_kind, summary=summary))
    result.pop('expanded')
    result['text'] = ''.join(chunks).strip()
    return result


if __name__ == '__main__':
    try:
        limit_memory()
        result = parse(json.load(sys.stdin.buffer))
    except Rejected as exc:
        result = dict(error=str(exc))
    except MemoryError:
        result = dict(error='limit')
    except (zipfile.BadZipFile, zipfile.LargeZipFile):
        result = dict(error='zip')
    except Exception:
        result = dict(error='invalid')
    sys.stdout.buffer.write(json.dumps(result, ensure_ascii=False).encode('utf-8'))
