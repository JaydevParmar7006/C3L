import { describe, expect, test } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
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

import type { LearningMaterial } from './material.model'

describe('Secure material metadata lookup', () => {
  const material: LearningMaterial = {
    id: 'material-1',
    courseId: 'course-a',
    moduleId: 'module-a',
    filename: 'lecture.pdf',
    storedFilename: crypto.randomUUID(),
    size: 24,
    mimeType: 'application/pdf',
    uploadedAt: new Date().toISOString(),
  }

  function seed(database: ReturnType<typeof openContentDatabase>) {
    createContentTables(database)

    for (const [courseId, moduleId] of [
      ['course-a', 'module-a'],
      ['course-a', 'module-b'],
      ['course-b', 'module-c'],
    ]) {
      saveModuleToDatabase(database, {
        id: moduleId,
        courseId,
        title: 'Test Module',
        createdAt: new Date().toISOString(),
        published: true,
        visibility: 'visible',
      })
    }

    saveLearningMaterialMetadata(material, database)
  }

  test('returns matching material metadata', () => {
    const db = openContentDatabase(':memory:')
    try {
      seed(db)
      expect(
        getLearningMaterialById(
          'course-a', 'module-a', 'material-1', db,
        ),
      ).toEqual(material)
    } finally {
      db.close()
    }
  })

  test('rejects cross-course material lookup', () => {
    const db = openContentDatabase(':memory:')
    try {
      seed(db)
      expect(
        getLearningMaterialById(
          'course-b', 'module-a', 'material-1', db,
        ),
      ).toBeNull()

      expect(
        getLearningMaterialById(
          'course-b', 'module-c', 'material-1', db,
        ),
      ).toBeNull()
    } finally {
      db.close()
    }
  })

  test('rejects cross-module material lookup', () => {
    const db = openContentDatabase(':memory:')
    try {
      seed(db)
      expect(
        getLearningMaterialById(
          'course-a', 'module-b', 'material-1', db,
        ),
      ).toBeNull()
    } finally {
      db.close()
    }
  })

  test('returns null for unknown material IDs', () => {
    const db = openContentDatabase(':memory:')
    try {
      seed(db)
      expect(
        getLearningMaterialById(
          'course-a', 'module-a', 'unknown', db,
        ),
      ).toBeNull()
    } finally {
      db.close()
    }
  })

  test('returns null for nonexistent modules', () => {
    const db = openContentDatabase(':memory:')
    try {
      seed(db)
      expect(
        getLearningMaterialById(
          'course-a', 'unknown', 'material-1', db,
        ),
      ).toBeNull()
    } finally {
      db.close()
    }
  })

  test('rejects empty identifiers', () => {
    const db = openContentDatabase(':memory:')
    try {
      seed(db)
      expect(
        getLearningMaterialById(
          '', 'module-a', 'material-1', db,
        ),
      ).toBeNull()

      expect(
        getLearningMaterialById(
          'course-a', '', 'material-1', db,
        ),
      ).toBeNull()

      expect(
        getLearningMaterialById(
          'course-a', 'module-a', ' ', db,
        ),
      ).toBeNull()
    } finally {
      db.close()
    }
  })

  test('retrieves metadata after reopening SQLite', () => {
    const folder = mkdtempSync(join(tmpdir(), 'c3l-download-'))
    const databasePath = join(folder, 'test.sqlite')

    try {
      const first = openContentDatabase(databasePath)
      try {
        seed(first)
      } finally {
        first.close()
      }

      const reopened = openContentDatabase(databasePath)
      try {
        expect(
          getLearningMaterialById(
            'course-a', 'module-a', 'material-1', reopened,
          ),
        ).toEqual(material)
      } finally {
        reopened.close()
      }
    } finally {
      rmSync(folder, { recursive: true, force: true })
    }
  })
})
