import type { Database } from 'bun:sqlite'
import type { LearningMaterial } from './material.model'
import { saveLearningMaterialMetadata } from './material.service'
import { MAX_MATERIAL_SIZE } from './material.validation'

const decoder = new TextDecoder()
const pdfMime = 'application/pdf'

export function hasPdfSignature(bytes: Uint8Array): boolean {
  return decoder.decode(bytes.subarray(0, 5)) === '%PDF-'
}

/** Basic format checks only. This is not a complete PDF parser or security scan. */
export function isSupportedPdf(bytes: Uint8Array): boolean {
  if (bytes.byteLength === 0 || bytes.byteLength > MAX_MATERIAL_SIZE) return false

  const header = decoder.decode(bytes.subarray(0, 12))
  if (!/^%PDF-(?:1\.[0-7]|2\.0)[\r\n]/.test(header)) return false

  const trailer = decoder.decode(bytes.subarray(-1024))
  const match = /(?:^|[\r\n])startxref[\t \r\n]+([0-9]+)[\t \r\n]+%%EOF[\t \r\n]*$/.exec(trailer)
  if (!match) return false

  const offset = Number(match[1])
  if (!Number.isSafeInteger(offset) || offset < 9 || offset >= bytes.byteLength) return false

  const crossReference = decoder.decode(bytes.subarray(offset, offset + 4096))
  if (/^xref[\t \r\n]+[0-9]+[\t ]+[0-9]+[\t \r\n]/.test(crossReference)) return true

  // Cross-reference streams are indirect objects with an XRef dictionary.
  const dictionary = crossReference.split(/\bstream[\r\n]/, 1)[0]
  return (
    /^[0-9]+[\t ]+[0-9]+[\t ]+obj[\t \r\n]+<</.test(dictionary) &&
    /\/Type[\t \r\n]*\/XRef\b/.test(dictionary) &&
    dictionary.trimEnd().endsWith('>>') &&
    /\bstream[\r\n]/.test(crossReference)
  )
}

export function savePdfMaterial(
  database: Database,
  material: LearningMaterial,
  bytes: Uint8Array,
): LearningMaterial {
  if (
    material.mimeType !== pdfMime ||
    material.size !== bytes.byteLength ||
    !isSupportedPdf(bytes)
  ) {
    throw new Error('Invalid or mismatched PDF content.')
  }

  return database.transaction(() => {
    const metadata = saveLearningMaterialMetadata(material, database)
    database
      .query('INSERT INTO learning_material_contents (material_id, pdf_bytes) VALUES (?, ?)')
      .run(metadata.id, bytes)
    return metadata
  })()
}

/**
 * Storage lookup only. Call after authorization using a database from a trusted storage root.
 * There is no default database or filesystem fallback.
 */
export function createPdfReader(database: Database) {
  return function readPdf(
    courseId: string,
    moduleId: string,
    materialId: string,
  ): Uint8Array<ArrayBuffer> | null {
    const row = database
      .query<{ pdf_bytes: Uint8Array<ArrayBuffer> }, [string, string, string, string, number]>(`
    SELECT c.pdf_bytes
    FROM learning_material_contents AS c
    JOIN learning_materials AS m ON m.id = c.material_id
    WHERE m.course_id = ? AND m.module_id = ? AND m.id = ?
      AND m.mime_type = ?
      AND typeof(c.pdf_bytes) = 'blob'
      AND length(c.pdf_bytes) BETWEEN 1 AND ?
      AND length(c.pdf_bytes) = m.size
  `)
      .get(courseId, moduleId, materialId, pdfMime, MAX_MATERIAL_SIZE)

    // Reject malformed data even if a different writer inserted it into the database.
    return row && isSupportedPdf(row.pdf_bytes) ? row.pdf_bytes : null
  }
}
