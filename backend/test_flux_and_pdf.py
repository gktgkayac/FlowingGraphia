import asyncio
import io
import unittest

import pymupdf
from PIL import Image, ImageDraw

from backend.agent import AgentChatRequest, agent_chat, agent_status
from backend.projects import _extract_pdf_figures_sync
from backend.sync import SyncPatch, get_sync_state, update_sync_state


class FluxAndPdfTests(unittest.TestCase):
    def test_agent_status_shape(self):
        body = agent_status()
        self.assertIn("env_gemini", body)
        self.assertIsInstance(body["env_gemini"], bool)

    def test_agent_chat_local_fallback(self):
        req = AgentChatRequest(message="Hello", provider="local")
        body = asyncio.run(agent_chat(req))
        self.assertEqual(body["provider"], "local")
        self.assertIsNone(body["reply"])

    def test_extract_pdf_figures_from_embedded_image(self):
        img = Image.new("RGB", (240, 180), "white")
        draw = ImageDraw.Draw(img)
        draw.line([(20, 150), (220, 30)], fill="blue", width=3)
        png_buf = io.BytesIO()
        img.save(png_buf, format="PNG")

        doc = pymupdf.open()
        page = doc.new_page(width=400, height=300)
        page.insert_image(pymupdf.Rect(40, 40, 280, 220), stream=png_buf.getvalue())
        pdf_bytes = doc.tobytes()
        doc.close()

        body = _extract_pdf_figures_sync(pdf_bytes, "paper.pdf")
        self.assertEqual(body["pages"], 1)
        self.assertGreaterEqual(len(body["figures"]), 1)
        fig = body["figures"][0]
        self.assertEqual(fig["page"], 1)
        self.assertEqual(fig["width"], 240)
        self.assertEqual(fig["height"], 180)
        self.assertTrue(fig["thumbnail"].startswith("data:image/png;base64,"))

    def test_extract_pdf_figures_rejects_corrupt_pdf(self):
        with self.assertRaises(ValueError):
            _extract_pdf_figures_sync(b"not-a-valid-pdf", "bad.pdf")

    def test_sync_state_roundtrip(self):
        before = get_sync_state()
        updated = update_sync_state(SyncPatch(theme="obsidian", preferences={"tolerance": 52}, client_id="test-mob"))
        self.assertEqual(updated["theme"], "obsidian")
        self.assertEqual(updated["preferences"]["tolerance"], 52)
        self.assertGreaterEqual(updated["version"], before.get("version", 0))
        # Restore light theme so local workspace stays clean
        update_sync_state(SyncPatch(theme=before.get("theme") or "light", client_id="test-reset"))


if __name__ == "__main__":
    unittest.main()
