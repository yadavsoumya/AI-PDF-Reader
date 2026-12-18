from dataclasses import dataclass
from pathlib import Path
import tempfile
from typing import Any, Literal
import pymupdf as fitz
import ocrmypdf

MIN_NATIVE_TEXT_CHARS = 30
ExtractionMethod = Literal["pymupdf", "ocrmypdf_tesseract"]


class PDFExtractionError(Exception):
    """Raised when a PDF is invalid, encrypted, empty, or fails extraction/OCR."""


@dataclass(frozen=True)
class ExtractedPage:
    """Immutable original content extracted for a single 1-indexed PDF page."""

    page_number: int
    extraction_method: ExtractionMethod
    raw_text: str
    structured_blocks: list[dict[str, Any]]


@dataclass(frozen=True)
class ExtractionResult:
    """Complete ordered 1..N page extraction output for a PDF document."""

    page_count: int
    pages: list[ExtractedPage]


def _extract_sorted_blocks(page: fitz.Page) -> tuple[str, list[dict[str, Any]]]:
    """Extract text blocks in natural reading order preserving paragraphs and headings."""
    raw_blocks = page.get_text("blocks", sort=True)
    structured_blocks: list[dict[str, Any]] = []
    text_parts: list[str] = []

    for block in raw_blocks:
        x0, y0, x1, y1, text, _block_no, block_type = block
        if block_type != 0:
            continue

        normalized = str(text).replace("\r\n", "\n").strip()
        if not normalized:
            continue

        block_index = len(structured_blocks)
        structured_blocks.append(
            {
                "block_index": block_index,
                "bbox": [
                    round(float(x0), 2),
                    round(float(y0), 2),
                    round(float(x1), 2),
                    round(float(y1), 2),
                ],
                "text": normalized,
                "block_type": "text",
            }
        )
        text_parts.append(normalized)

    return "\n\n".join(text_parts), structured_blocks


def _run_selective_ocr(
    ocr_source_doc: fitz.Document,
    ocr_page_numbers: list[int],
) -> dict[int, ExtractedPage]:
    """Run OCRmyPDF + Tesseract on scanned-only sub-PDF pages and map back to original page numbers."""
    with tempfile.TemporaryDirectory(prefix="ai_pdf_ocr_") as tmp_dir:
        tmp_path = Path(tmp_dir)
        temp_in = tmp_path / "scanned_pages_in.pdf"
        temp_out = tmp_path / "scanned_pages_out.pdf"
        ocr_source_doc.save(str(temp_in))

        try:
            ocrmypdf.ocr(
                str(temp_in),
                str(temp_out),
                force_ocr=True,
                deskew=True,
                optimize=0,
                output_type="pdf",
            )
        except Exception as exc:  # noqa: BLE001
            raise PDFExtractionError(f"OCR processing failed: {exc}") from exc

        ocr_out_doc: fitz.Document | None = None
        try:
            ocr_out_doc = fitz.open(str(temp_out))
            if len(ocr_out_doc) != len(ocr_page_numbers):
                raise PDFExtractionError(
                    f"OCR output page count mismatch: expected {len(ocr_page_numbers)}, got {len(ocr_out_doc)}."
                )

            ocr_pages: dict[int, ExtractedPage] = {}
            for i, original_page_number in enumerate(ocr_page_numbers):
                raw_text, structured_blocks = _extract_sorted_blocks(ocr_out_doc[i])
                ocr_pages[original_page_number] = ExtractedPage(
                    page_number=original_page_number,
                    extraction_method="ocrmypdf_tesseract",
                    raw_text=raw_text,
                    structured_blocks=structured_blocks,
                )
            return ocr_pages
        except PDFExtractionError:
            raise
        except Exception as exc:  # noqa: BLE001
            raise PDFExtractionError(f"Failed to read OCR output PDF: {exc}") from exc
        finally:
            if ocr_out_doc is not None:
                ocr_out_doc.close()


def extract_pdf_pages(pdf_bytes: bytes) -> ExtractionResult:
    """
    Perform page-level hybrid extraction on a PDF byte stream.

    Native pages (>= 30 selectable characters) are extracted directly with PyMuPDF.
    Scanned pages (< 30 selectable characters) are bundled into a sub-PDF and OCR'd
    with OCRmyPDF + Tesseract, then merged back in strict 1..N page order.
    """
    if not pdf_bytes or not pdf_bytes.lstrip().startswith(b"%PDF-"):
        raise PDFExtractionError("Invalid PDF payload: missing %PDF- file header.")

    src_doc: fitz.Document | None = None
    ocr_source_doc: fitz.Document | None = None

    try:
        try:
            src_doc = fitz.open(stream=pdf_bytes, filetype="pdf")
        except Exception as exc:  # noqa: BLE001
            raise PDFExtractionError(f"Corrupt or unreadable PDF file: {exc}") from exc

        if src_doc.needs_pass:
            raise PDFExtractionError(
                "PDF is encrypted or password-protected. Please unlock it before uploading."
            )

        page_count = len(src_doc)
        if page_count == 0:
            raise PDFExtractionError("PDF contains zero pages.")

        extracted_by_page: dict[int, ExtractedPage] = {}
        ocr_indices: list[int] = []
        ocr_page_numbers: list[int] = []
        ocr_source_doc = fitz.open()

        for idx in range(page_count):
            page_number = idx + 1
            page = src_doc[idx]
            selectable_text = page.get_text("text").strip()

            if len(selectable_text) >= MIN_NATIVE_TEXT_CHARS:
                raw_text, structured_blocks = _extract_sorted_blocks(page)
                extracted_by_page[page_number] = ExtractedPage(
                    page_number=page_number,
                    extraction_method="pymupdf",
                    raw_text=raw_text,
                    structured_blocks=structured_blocks,
                )
            else:
                ocr_indices.append(idx)
                ocr_page_numbers.append(page_number)
                ocr_source_doc.insert_pdf(src_doc, from_page=idx, to_page=idx)

        if ocr_indices:
            ocr_pages = _run_selective_ocr(ocr_source_doc, ocr_page_numbers)
            extracted_by_page.update(ocr_pages)

        ordered_pages = [
            extracted_by_page[page_num] for page_num in range(1, page_count + 1)
        ]
        return ExtractionResult(page_count=page_count, pages=ordered_pages)
    finally:
        if ocr_source_doc is not None:
            ocr_source_doc.close()
        if src_doc is not None:
            src_doc.close()
