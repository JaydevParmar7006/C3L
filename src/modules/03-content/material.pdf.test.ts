import { expect, test } from 'bun:test'
import { existsSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Database } from 'bun:sqlite'
import {
  createContentTables,
  getMaterialsFromDatabase,
  openContentDatabase,
  saveMaterialToDatabase,
  saveModuleToDatabase,
} from './content.database'
import type { LearningMaterial } from './material.model'
import { createPdfReader, isSupportedPdf, savePdfMaterial } from './material.pdf'
import { testPdf } from './material.pdf.test-fixture'
import { createMaterialUploadRoutes } from './material.upload.routes'
import { MAX_MATERIAL_SIZE } from './material.validation'

const bytes = new TextEncoder().encode(testPdf())
const module = {
  id: 'module-a',
  courseId: 'course-a',
  title: 'Course material',
  createdAt: '2026-12-08T00:00:00.000Z',
  published: false,
  visibility: 'hidden',
} as const
const material: LearningMaterial = {
  id: 'material-a',
  courseId: module.courseId,
  moduleId: module.id,
  filename: 'lecture.pdf',
  storedFilename: 'opaque-legacy-field',
  size: bytes.byteLength,
  mimeType: 'application/pdf',
  uploadedAt: module.createdAt,
}

function initialize(database: Database) {
  createContentTables(database)
  saveModuleToDatabase(database, module)
}

function inMemory(run: (database: Database) => void) {
  const database = openContentDatabase(':memory:')
  try {
    initialize(database)
    run(database)
  } finally {
    database.close()
  }
}

test('persists exact bytes and unchanged metadata across a database close and reopen', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'c3l-pdf-blob-'))
  const path = join(directory, 'isolated.sqlite')
  try {
    const writer = openContentDatabase(path)
    try {
      initialize(writer)
      expect(savePdfMaterial(writer, material, bytes)).toEqual(material)
    } finally {
      writer.close()
    }
    const reader = openContentDatabase(path)
    try {
      expect(getMaterialsFromDatabase(reader, module.courseId, module.id)).toEqual([material])
      expect(createPdfReader(reader)(module.courseId, module.id, material.id)).toEqual(bytes)
      expect(createPdfReader(reader)('course-b', module.id, material.id)).toBeNull()
      expect(createPdfReader(reader)(module.courseId, 'module-b', material.id)).toBeNull()
      expect(createPdfReader(reader)(module.courseId, module.id, 'missing')).toBeNull()
    } finally {
      reader.close()
    }
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
})

test('rolls metadata back when the BLOB insert fails', () => {
  inMemory((database) => {
    database.exec(`
      CREATE TRIGGER reject_pdf BEFORE INSERT ON learning_material_contents
      BEGIN SELECT RAISE(ABORT, 'blocked PDF insert'); END;
    `)
    expect(() => savePdfMaterial(database, material, bytes)).toThrow('blocked PDF insert')
    expect(getMaterialsFromDatabase(database, module.courseId, module.id)).toEqual([])
    expect(
      database.query('SELECT count(*) AS count FROM learning_material_contents').get(),
    ).toEqual({ count: 0 })
  })
})

test('requires an existing material and one non-empty BLOB per material ID', () => {
  inMemory((database) => {
    const insert = database.query('INSERT INTO learning_material_contents VALUES (?, ?)')
    expect(() => insert.run('missing', bytes)).toThrow()
    saveMaterialToDatabase(database, material)
    expect(() => insert.run(material.id, new Uint8Array())).toThrow()
    expect(() => insert.run(material.id, 'text is not binary')).toThrow()
    insert.run(material.id, bytes)
    expect(() => insert.run(material.id, bytes)).toThrow()
    database.query('DELETE FROM learning_materials WHERE id = ?').run(material.id)
    expect(
      database.query('SELECT count(*) AS count FROM learning_material_contents').get(),
    ).toEqual({ count: 0 })
  })
})

test('legacy PDF rows remain listable and never fall back to disk', () => {
  inMemory((database) => {
    saveMaterialToDatabase(database, material)
    expect(getMaterialsFromDatabase(database, module.courseId, module.id)).toEqual([material])
    expect(createPdfReader(database)(module.courseId, module.id, material.id)).toBeNull()
  })
})

test('SQL rejects oversized BLOBs and filters an oversized row before selecting bytes', () => {
  inMemory((database) => {
    const size = MAX_MATERIAL_SIZE + 1
    saveMaterialToDatabase(database, { ...material, size })
    const oversized = database.query(
      'INSERT INTO learning_material_contents VALUES (?, zeroblob(?))',
    )
    expect(() => oversized.run(material.id, size)).toThrow()

    // Model legacy/corrupt data in a disposable database, without relaxing the production schema.
    database.exec('PRAGMA ignore_check_constraints = ON')
    oversized.run(material.id, size)
    database.exec('PRAGMA ignore_check_constraints = OFF')
    expect(
      database.query('SELECT length(pdf_bytes) AS size FROM learning_material_contents').get(),
    ).toEqual({ size })
    expect(createPdfReader(database)(module.courseId, module.id, material.id)).toBeNull()
  })
})

test.each([
  ['empty', ''],
  ['plain text', 'not a PDF'],
  ['signature only', '%PDF-1.4\n'],
  ['missing EOF', testPdf().replace('%%EOF', '')],
  ['out-of-range xref', testPdf().replace(/startxref\n[0-9]+/, 'startxref\n9999999')],
  ['non-xref offset', testPdf().replace(/startxref\n[0-9]+/, 'startxref\n1')],
])('rejects %s PDF content', (_label, text) => {
  const invalid = new TextEncoder().encode(text)
  expect(isSupportedPdf(invalid)).toBe(false)
  inMemory((database) => {
    expect(() =>
      savePdfMaterial(database, { ...material, size: invalid.byteLength }, invalid),
    ).toThrow()
    expect(getMaterialsFromDatabase(database, module.courseId, module.id)).toEqual([])
  })
})

test('rejects oversized and mismatched data at the writer', () => {
  inMemory((database) => {
    const oversized = new Uint8Array(MAX_MATERIAL_SIZE + 1)
    expect(() =>
      savePdfMaterial(database, { ...material, size: oversized.byteLength }, oversized),
    ).toThrow()
    expect(() =>
      savePdfMaterial(database, { ...material, size: bytes.byteLength + 1 }, bytes),
    ).toThrow()
    expect(() => savePdfMaterial(database, { ...material, mimeType: 'video/mp4' }, bytes)).toThrow()
    expect(getMaterialsFromDatabase(database, module.courseId, module.id)).toEqual([])
  })
})

function upload(file: File) {
  const form = new FormData()
  form.set('file', file)
  return new Request(
    `http://localhost/api/courses/${module.courseId}/modules/${module.id}/materials`,
    {
      method: 'POST',
      body: form,
    },
  )
}

test.each([
  ['lecture.doc', 'application/msword'],
  ['lecture.docx', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'],
  ['lecture.mp4', 'video/mp4'],
  ['lecture.webm', 'video/webm'],
])('keeps the legacy upload path for %s', async (filename, type) => {
  const directory = await mkdtemp(join(tmpdir(), 'c3l-file-compat-'))
  const database = openContentDatabase(':memory:')
  try {
    initialize(database)
    const app = createMaterialUploadRoutes({
      database,
      uploadDirectory: directory,
      authorizeInstructor: () => true,
    })
    const response = await app.handle(upload(new File(['legacy bytes'], filename, { type })))
    expect(response.status).toBe(201)
    const { material: uploaded } = (await response.json()) as { material: LearningMaterial }
    expect(uploaded).toMatchObject({ filename, mimeType: type })
    expect(await Bun.file(join(directory, uploaded.storedFilename)).text()).toBe('legacy bytes')
    expect(createPdfReader(database)(module.courseId, module.id, uploaded.id)).toBeNull()
  } finally {
    database.close()
    await rm(directory, { recursive: true, force: true })
  }
})

test.each([
  ['spoofed PDF', 'lecture.pdf', 'application/pdf', 'plain text'],
  ['PDF with a different MIME', 'lecture.doc', 'application/msword', testPdf()],
  ['PDF extension with a different MIME', 'lecture.pdf', 'application/msword', 'plain text'],
])('rejects %s at the upload route', async (_label, filename, type, contents) => {
  const directory = await mkdtemp(join(tmpdir(), 'c3l-pdf-invalid-'))
  const uploadDirectory = join(directory, 'must-not-exist')
  const database = openContentDatabase(':memory:')
  try {
    initialize(database)
    const app = createMaterialUploadRoutes({
      database,
      uploadDirectory,
      authorizeInstructor: () => true,
    })
    const response = await app.handle(upload(new File([contents], filename, { type })))
    expect(response.status).toBe(400)
    expect(getMaterialsFromDatabase(database, module.courseId, module.id)).toEqual([])
    expect(existsSync(uploadDirectory)).toBe(false)
  } finally {
    database.close()
    await rm(directory, { recursive: true, force: true })
  }
})
