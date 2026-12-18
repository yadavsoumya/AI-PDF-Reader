from pathlib import Path
from unittest.mock import patch
import pymupdf as fitz
import pytest

from app.services.pdf_extractor import PDFExtractionError, extract_pdf_pages
from tests.conftest import build_pdf_bytes


def test_native_digital_pdf_preserves_reading_order_and_conclusion() -> None:
    # Insert bottom paragraph before top heading in stream order to verify sort=True reading order
    pdf_bytes = build_pdf_bytes(
        [
            (
                "native",
                [
                    (72, 220, "Paragraph 1: Detailed background on archival ingestion systems."),
                    (72, 80, "1. Introduction and Overview"),
                ],
            ),
            (
                "native",
                [
                    (72, 100, "2. Architecture Details and Vector Storage Strategy"),
                    (72, 160, "Paragraph 2: Chunks keep page numbers and reading order intact."),
                ],
            ),
            (
                "native",
                [
                    (72, 240, "Original Conclusion: All invariants were verified end-to-end."),
                    (72, 90, "3. Conclusion"),
                ],
            ),
        ]
    )

    with patch("app.services.pdf_extractor.ocrmypdf.ocr") as mock_ocr:
        result = extract_pdf_pages(pdf_bytes)

    mock_ocr.assert_not_called()
    assert result.page_count == 3
    assert [p.page_number for p in result.pages] == [1, 2, 3]
    assert all(p.extraction_method == "pymupdf" for p in result.pages)

    p1_text = result.pages[0].raw_text
    assert p1_text.index("1. Introduction and Overview") < p1_text.index("Paragraph 1:")

    p3_text = result.pages[2].raw_text
    assert p3_text.index("3. Conclusion") < p3_text.index("Original Conclusion:")
    assert "Original Conclusion: All invariants were verified end-to-end." in p3_text


def test_scanned_image_only_pdf_runs_ocrmypdf_and_maps_pages() -> None:
    pdf_bytes = build_pdf_bytes(
        [
            ("scanned", [(72, 100, "Scanned Contract Page One")]),
            ("scanned", [(72, 100, "Scanned Contract Conclusion Page Two")]),
        ]
    )

    def fake_ocr(input_path: str, output_path: str, **kwargs: object) -> None:
        assert kwargs.get("force_ocr") is True
        assert kwargs.get("deskew") is True
        assert kwargs.get("optimize") == 0
        assert kwargs.get("output_type") == "pdf"

        in_doc = fitz.open(input_path)
        assert len(in_doc) == 2
        in_doc.close()

        out_pdf = build_pdf_bytes(
            [
                ("native", [(72, 100, "OCR Page 1: Master Services Agreement clauses.")]),
                ("native", [(72, 100, "OCR Page 2: Conclusion and authorized signatures.")]),
            ]
        )
        Path(output_path).write_bytes(out_pdf)

    with patch("app.services.pdf_extractor.ocrmypdf.ocr", side_effect=fake_ocr) as mock_ocr:
        result = extract_pdf_pages(pdf_bytes)

    mock_ocr.assert_called_once()
    assert result.page_count == 2
    assert [p.page_number for p in result.pages] == [1, 2]
    assert [p.extraction_method for p in result.pages] == [
        "ocrmypdf_tesseract",
        "ocrmypdf_tesseract",
    ]
    assert "Master Services Agreement" in result.pages[0].raw_text
    assert "Conclusion and authorized signatures" in result.pages[1].raw_text


def test_mixed_three_page_pdf_selectively_ocrs_only_page_two() -> None:
    # Exact mixed test: Page 1 native text, Page 2 scanned image, Page 3 native text
    pdf_bytes = build_pdf_bytes(
        [
            ("native", [(72, 100, "Page 1: Native Digital Executive Overview and Context.")]),
            ("scanned", [(72, 100, "Page 2: Scanned Financial Ledger Table")]),
            ("native", [(72, 100, "Page 3: Native Original Conclusion and Final Recommendations.")]),
        ]
    )

    ocr_subpdf_counts: list[int] = []

    def fake_ocr(input_path: str, output_path: str, **_kwargs: object) -> None:
        in_doc = fitz.open(input_path)
        ocr_subpdf_counts.append(len(in_doc))
        in_doc.close()

        out_pdf = build_pdf_bytes(
            [("native", [(72, 100, "OCR Page 2: Audited Financial Ledger Totals.")])]
        )
        Path(output_path).write_bytes(out_pdf)

    with patch("app.services.pdf_extractor.ocrmypdf.ocr", side_effect=fake_ocr) as mock_ocr:
        result = extract_pdf_pages(pdf_bytes)

    mock_ocr.assert_called_once()
    # Selective OCR must receive ONLY the single scanned page (Page 2)
    assert ocr_subpdf_counts == [1]
    assert result.page_count == 3
    assert [p.page_number for p in result.pages] == [1, 2, 3]
    assert [p.extraction_method for p in result.pages] == [
        "pymupdf",
        "ocrmypdf_tesseract",
        "pymupdf",
    ]
    assert "Native Digital Executive Overview" in result.pages[0].raw_text
    assert "Audited Financial Ledger Totals" in result.pages[1].raw_text
    assert "Native Original Conclusion" in result.pages[2].raw_text


def test_rejects_corrupt_empty_and_encrypted_pdfs() -> None:
    with pytest.raises(PDFExtractionError):
        extract_pdf_pages(b"")

    with pytest.raises(PDFExtractionError):
        extract_pdf_pages(b"not a pdf at all")

    with pytest.raises(PDFExtractionError):
        extract_pdf_pages(b"%PDF-1.7\ncorrupted binary payload")

    doc = fitz.open()
    page = doc.new_page()
    page.insert_text((72, 72), "Confidential password protected content with 30+ chars.")
    encrypted_bytes = doc.tobytes(
        encryption=fitz.PDF_ENCRYPT_AES_256,
        user_pw="secret123",
        owner_pw="owner123",
    )
    doc.close()

    with pytest.raises(PDFExtractionError):
        extract_pdf_pages(encrypted_bytes)
