import { expect, test } from 'bun:test'
import { constants } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import {
  openContentDatabase,
  createContentTables,
  saveModuleToDatabase,
} from './content.database'

import {
  saveLearningMaterialMetadata,
  getLearningMaterialById,
} from './material.service'

import {
  saveLearningMaterial,
  readStoredLearningMaterial,
} from './material.storage'

const supportsSecureReading =
  process.platform !== 'win32' &&
  Number.isInteger(constants.O_NOFOLLOW) &&
  constants.O_NOFOLLOW > 0 &&
  Number.isInteger(constants.O_NONBLOCK) &&
  constants.O_NONBLOCK > 0

test('persists material metadata and enforces platform-specific secure retrieval', async () => {
  const root = await mkdtemp(
    join(tmpdir(), 'c3l-download-integration-'),
  )

  const databasePath = join(root, 'test.sqlite')
  const uploadDirectory = join(root, 'uploads')

  const original = new Uint8Array([
    37, 80, 68, 70, 45, 49, 46, 52,
    0, 10, 128, 255,
  ])

  const file = new File(
    [original],
    'lecture.pdf',
    { type: 'application/pdf' },
  )

  try {
    const first = openContentDatabase(databasePath)

    try {
      createContentTables(first)

      saveModuleToDatabase(first, {
        id: 'module-a',
        courseId: 'course-a',
        title: 'Download Integration',
        createdAt: new Date().toISOString(),
        published: true,
        visibility: 'visible',
      })

      const saved = await saveLearningMaterial(
        file, uploadDirectory,
      )

      saveLearningMaterialMetadata({
        id: 'material-a',
        courseId: 'course-a',
        moduleId: 'module-a',
        filename: file.name,
        storedFilename: saved.storedFilename,
        size: file.size,
        mimeType: file.type,
        uploadedAt: new Date().toISOString(),
      }, first)
    } finally {
      first.close()
    }

    const reopened = openContentDatabase(databasePath)

    try {
      const metadata = getLearningMaterialById(
        'course-a',
        'module-a',
        'material-a',
        reopened,
      )

      expect(metadata).not.toBeNull()

      if (!metadata) {
        throw new Error('Material metadata missing')
      }

      expect(metadata.filename).toBe(file.name)
      expect(metadata.mimeType).toBe(file.type)
      expect(metadata.size).toBe(file.size)

      // Verify that the uploaded file still exists
      // and contains the original bytes after reopening SQLite.
      const storedFile = Bun.file(
        join(uploadDirectory, metadata.storedFilename),
      )

      expect(await storedFile.exists()).toBe(true)

      expect(
        new Uint8Array(await storedFile.arrayBuffer()),
      ).toEqual(original)

      const bytes = await readStoredLearningMaterial(
        metadata.storedFilename,
        uploadDirectory,
      )

      if (supportsSecureReading) {
        expect(bytes).toEqual(original)
        expect(bytes?.byteLength).toBe(metadata.size)
      } else {
        // Retrieval must remain disabled until the
        // required filesystem protections are verified.
        expect(bytes).toBeNull()
      }

      expect(
        getLearningMaterialById(
          'wrong-course',
          'module-a',
          'material-a',
          reopened,
        ),
      ).toBeNull()
    } finally {
      reopened.close()
    }
  } finally {
    await rm(root, {
      recursive: true,
      force: true,
    })
  }
})