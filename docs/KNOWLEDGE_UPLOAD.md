# Knowledge Upload Workbench

The knowledge workbench accepts files through the admin console and stores them
in the configured media object-storage backend before queueing parsing and
embedding.

## Supported Files

- PDF
- DOCX
- UTF-8 TXT
- UTF-8 Markdown (`.md`, `.markdown`)
- UTF-8 JSON

The default maximum upload size is 10 MiB. The API's multipart transport cap is
25 MiB and the parser cap is controlled by `KNOWLEDGE_MAX_PARSE_BYTES`.

The single-file endpoint keeps the 10 MiB workbench limit. The batch endpoint
`POST /admin/v1/knowledge-bases/:id/files/batch` accepts up to 10 files in the
multipart field `files`, with a 20 MiB limit per file and a 100 MiB combined
limit. Batch validation is evaluated per file, so one invalid file does not
discard valid files in the same request. The response contains:

```json
{
  "items": [
    {
      "fileName": "handbook.pdf",
      "status": "created",
      "fileId": "file-id",
      "reason": null
    }
  ],
  "totals": {
    "accepted": 1,
    "rejected": 0,
    "failed": 0
  }
}
```

Possible item statuses are `created`, `rejected`, and `failed`. Duplicate
content is rejected by hash instead of creating a second file record. The
endpoint uses the existing `knowledge.file.upload` permission and remains
bounded by the authenticated App and Tenant context.

## Admin Workbench Behavior

The knowledge upload drawer accepts multiple files through the picker or by
dragging files into the drop area. It applies the batch endpoint limits before
submission, shows each file's size and state, and keeps the drawer open when
only part of a batch succeeds.

- Files that pass client validation move through `queued`, `uploading`, and
  `created`.
- Server-side validation failures are shown as `rejected` with a stable reason.
  The user can remove the file and select a replacement.
- Transport or service failures remain retryable from the file row or from the
  batch retry action.
- Cancelling an in-flight request aborts it and leaves the affected files in a
  retryable cancelled state.
- Successful files refresh the knowledge-file list immediately. When every
  selected file succeeds, the drawer closes and keeps the existing success
  confirmation.

The client mirrors the server limits for immediate feedback. The API remains
authoritative for extension, MIME type, file signature, duplicate hash, object
storage, and scope checks.

Uploads are rejected when the extension, declared MIME type, and file signature
do not agree. JSON files must contain valid JSON. File names cannot contain path
separators or control characters.

## Storage

The upload uses the media-purpose object-storage configuration when one exists.
Otherwise it falls back to the MinIO settings in the deployment environment.

Object keys are scoped by prefix, App, Tenant or `app-wide`, knowledge base, and
a random UUID. A database failure after an object write triggers a best-effort
object deletion. A failed object deletion during file removal is reported in
the response and audit record so the integrity inspector can identify the
orphan.

## Parse Lifecycle

1. `POST /admin/v1/knowledge-bases/:id/files/upload` stores the file.
   Multi-file workbench uploads use
   `POST /admin/v1/knowledge-bases/:id/files/batch` instead.
2. The API creates the file asset, knowledge-file record, and parse task in one
   database transaction.
3. BullMQ receives a `parse-file` job.
4. The worker marks the task running, extracts text, creates chunks and
   embeddings, and records success or a stable failure message.
5. Failed or cancelled files can be retried through
   `POST /admin/v1/knowledge-files/:id/retry`.
6. Files can be deleted through `DELETE /admin/v1/knowledge-files/:id` with a
   required reason.

Running parse tasks cannot be deleted. Completed or failed files can be
retried. Retry creates a new task and retains the original file object.

## Permissions

- `knowledge.file.upload`
- `knowledge.file.read`
- `knowledge.chunk.read`
- `knowledge.file.retry`
- `knowledge.file.delete`
- `knowledge.integrity.read`

Every operation remains bounded by the authenticated App and Tenant context.
The worker rechecks the knowledge base and file ownership before parsing.

## Operational Checks

1. Confirm the media object-storage connection test passes.
2. Upload a small text file and wait for `parseStatus=succeeded`.
3. Inspect the generated chunks and run a RAG recall test.
4. Force a failed parse and verify manual retry creates a new task.
5. Delete the file and confirm the knowledge-file record, chunks, and object
   are removed or explicitly reported as orphaned.
6. Run the integrity inspector against the affected knowledge base.

Citation IDs and the index-rebuild version ledger are implemented for admin
and open RAG responses. Malware scanning, OCR for scanned PDFs, media
transcription, and atomic staged index switching remain adapter-level
extensions.
