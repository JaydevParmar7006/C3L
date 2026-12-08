# Student PDF integration contract

The view and download factories share the student study policy. Application startup mounts neither factory. The student UI's `showPdfActions` option defaults to false. Enable it only in an explicitly approved composition that mounts both actions with the approved reader. Existing metadata URLs and response fields remain unchanged.

## Reader coordination

`readPdf({ courseId, moduleId, materialId })` receives IDs from the authorized metadata record. The reader can use that key for a scoped BLOB lookup. It receives no path, stored filename, database schema assumptions, or request headers. Confirm with the storage owner how metadata and bytes are committed together and how existing materials without BLOBs will be handled.

Return verified PDF bytes, bounded before allocation or transfer, with the same maximum as `MAX_MATERIAL_SIZE`. Return `null` for unavailable bytes, which produce HTTP 404. Throw for storage failures, which produce a sanitized HTTP 500. The route checks the returned size as a second boundary. Any separate outage status needs a coordinated reader contract. The storage design and migration remain subject to security review.
