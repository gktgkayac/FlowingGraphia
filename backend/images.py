from io import BytesIO

import pymupdf
from PIL import Image

MAX_BYTES = 25 * 1024 * 1024
EXTENSIONS = {
    "PNG": {"png"}, "JPEG": {"jpeg", "jpg"}, "BMP": {"bmp"},
    "TIFF": {"tif", "tiff"}, "PDF": {"pdf"},
}


class ImportProblem(ValueError):
    pass


def validate_size(width, height):
    if not (0 < width <= 16384 and 0 < height <= 16384 and width * height <= 24000000):
        raise ImportProblem("Use an image up to 16,384 pixels per side and 24 megapixels.")


def validate_page(number, count):
    if not 1 <= number <= count:
        raise ImportProblem(f"Choose a page or frame from 1 to {count}.")


def render_pdf(data, number):
    with pymupdf.open(stream=data, filetype="pdf") as doc:
        if not doc.is_pdf or doc.needs_pass:
            raise ImportProblem("Choose an unlocked PDF.")
        count = doc.page_count
        validate_page(number, count)
        page = doc[number - 1]
        bounds = (page.rect * pymupdf.Matrix(2, 2)).irect
        validate_size(bounds.width, bounds.height)
        pixels = page.get_pixmap(dpi=144)
        return pixels.tobytes("png"), pixels.width, pixels.height, count


def render_raster(data, number, expected):
    with Image.open(BytesIO(data), formats=[expected]) as image:
        count = image.n_frames if expected == "TIFF" else 1
        validate_page(number, count)
        image.seek(number - 1)
        validate_size(*image.size)
        preview = BytesIO()
        # Do not resize or apply EXIF rotations in the browser.
        image.load()
        image.info.pop("exif", None)
        image.info.pop("icc_profile", None)
        if image.mode not in ("1", "L", "LA", "RGB", "RGBA", "P", "I;16"):
            image = image.convert("RGBA")
        image.save(preview, "PNG", compress_level=1)
        return preview.getvalue(), image.width, image.height, count


def import_image(data, filename, number):
    extension = filename.rsplit(".", 1)[-1].lower()
    fmt = next((key for key, values in EXTENSIONS.items() if extension in values), None)
    if not fmt or "." not in filename:
        raise ImportProblem("Choose a PNG, JPEG, BMP, TIFF or PDF file.")
    if not data:
        raise ImportProblem("The file is empty.")
    try:
        if fmt == "PDF":
            if b"%PDF-" not in data[:1024]:
                raise ImportProblem("Invalid PDF header.")
            preview, width, height, count = render_pdf(data, number)
        else:
            preview, width, height, count = render_raster(data, number, fmt)
    except ImportProblem:
        raise
    except Exception as error:
        raise ImportProblem("Cannot decode this file. Check its format, size and contents.") from error
    return preview, dict(filename=filename, format=fmt, width=width, height=height,
                         number=number, count=count, size=len(data))
