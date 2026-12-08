# SQLite PDF storage candidate

New PDF uploads use a one-to-one `learning_material_contents` row with a foreign key to `learning_materials.id` and cascading deletion. SQLite enforces the BLOB type and a nonzero length of at most 20 MiB. Metadata and bytes commit in one transaction. Existing material IDs and metadata responses, including the optional legacy storage field, keep their shape. Listing never projects the BLOB. DOC, DOCX, MP4, and WebM retain the file-backed upload path.

The upload verifies a PDF header, a final EOF marker and a plausible cross-reference target, and rejects MIME mismatches. These checks are not a complete PDF parser or security scan. The 20 MiB file limit applies before reading the file into a byte array. The current multipart parser and server request-body limit still govern request parsing. Production rollout should set and verify an appropriate ingress limit and concurrent memory budget.

## Phase 2 integration

The unmounted `createPdfReader(database)` binds the approved database connection once and returns `readPdf(courseId, moduleId, materialId)`. Adapt Phase 2's object-shaped argument to these three positional IDs in the trusted composition. Retain Phase 2 authorization and visibility checks ahead of the reader. The query matches all three IDs, metadata MIME and size, and bounds the BLOB in SQL before returning bytes. A missing BLOB returns null. Legacy PDF metadata remains listable. A separate authorized re-upload or migration is required to serve legacy bytes. There is no filesystem fallback.

## Windows deployment gate

The default database is `src/modules/03-content/.c3l-content-data/content.sqlite`. The port-3103 demo uses `demo.sqlite` under its configured data directory. Existing repository storage was found to inherit Modify for Authenticated Users. The inspected isolated demo location has inherited read access for other identities and is not approved for sensitive PDFs either.

Before wiring a real reader, provision and verify a private storage root for the dedicated application identity. Restrict reading, writing, replacement and ACL modification to trusted identities. Check effective permissions on the database, every relevant ancestor that can replace directory entries, journal and WAL/SHM sidecars, backups, and restore locations. Sidecars may be transient. A snapshot showing no sidecars does not establish safe inheritance. No ACL changes or legacy migration are included. Keep retrieval disabled until deployment storage and the Phase 2 composition are reviewed.
