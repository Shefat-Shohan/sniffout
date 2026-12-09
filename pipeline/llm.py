"""Small OpenAI client on the standard library: Chat Completions with Structured Outputs
(strict JSON schema) and the Batch API (about half price, results within 24 hours).

Env: OPENAI_API_KEY, OPENAI_MODEL (default below; check it is a current small, fast model
that supports Structured Outputs before a real run).
"""

from __future__ import annotations

import json
import os
import urllib.error
import urllib.request
import uuid

API = "https://api.openai.com/v1"
DEFAULT_MODEL = "gpt-5-mini"


def model_name() -> str:
    return os.environ.get("OPENAI_MODEL") or DEFAULT_MODEL


def has_key() -> bool:
    return bool(os.environ.get("OPENAI_API_KEY"))


def chat_body(messages: list[dict], schema: dict, schema_name: str, model: str | None = None) -> dict:
    """Request body for /v1/chat/completions; also used as the `body` of each Batch API line."""
    return {
        "model": model or model_name(),
        "messages": messages,
        "response_format": {
            "type": "json_schema",
            "json_schema": {"name": schema_name, "strict": True, "schema": schema},
        },
    }


def parse_chat_response(resp: dict) -> dict:
    """The JSON object the model returned, or an exception if it refused or was cut off."""
    choice = resp["choices"][0]
    msg = choice["message"]
    if msg.get("refusal"):
        raise ValueError(f"model refused: {msg['refusal']}")
    if choice.get("finish_reason") == "length":
        raise ValueError("model output cut off (finish_reason=length)")
    return json.loads(msg["content"])


class OpenAI:
    def __init__(self, key: str | None = None):
        self.key = key or os.environ.get("OPENAI_API_KEY", "")
        if not self.key:
            raise RuntimeError("Set OPENAI_API_KEY.")

    def _call(self, method: str, path: str, body: bytes | None = None, content_type: str = "application/json",
              raw: bool = False, timeout: int = 120):
        req = urllib.request.Request(f"{API}{path}", data=body, method=method)
        req.add_header("Authorization", f"Bearer {self.key}")
        if body is not None:
            req.add_header("Content-Type", content_type)
        try:
            with urllib.request.urlopen(req, timeout=timeout) as resp:
                data = resp.read()
                return data if raw else json.loads(data.decode())
        except urllib.error.HTTPError as e:
            raise RuntimeError(f"OpenAI {method} {path} failed: {e.code} {e.read().decode()[:500]}") from e

    def chat_json(self, messages: list[dict], schema: dict, schema_name: str) -> dict:
        body = json.dumps(chat_body(messages, schema, schema_name)).encode()
        return parse_chat_response(self._call("POST", "/chat/completions", body))

    # ------------------------------------------------------------ Batch API
    def upload_batch_file(self, jsonl: bytes, filename: str) -> str:
        boundary = uuid.uuid4().hex
        parts = [
            f"--{boundary}\r\nContent-Disposition: form-data; name=\"purpose\"\r\n\r\nbatch\r\n".encode(),
            (f"--{boundary}\r\nContent-Disposition: form-data; name=\"file\"; filename=\"{filename}\"\r\n"
             f"Content-Type: application/jsonl\r\n\r\n").encode(),
            jsonl,
            f"\r\n--{boundary}--\r\n".encode(),
        ]
        res = self._call("POST", "/files", b"".join(parts), f"multipart/form-data; boundary={boundary}")
        return res["id"]

    def create_batch(self, input_file_id: str, metadata: dict | None = None) -> dict:
        body = {"input_file_id": input_file_id, "endpoint": "/v1/chat/completions", "completion_window": "24h"}
        if metadata:
            body["metadata"] = {k: str(v) for k, v in metadata.items()}
        return self._call("POST", "/batches", json.dumps(body).encode())

    def get_batch(self, batch_id: str) -> dict:
        return self._call("GET", f"/batches/{batch_id}")

    def file_content(self, file_id: str) -> str:
        return self._call("GET", f"/files/{file_id}/content", raw=True, timeout=300).decode()
