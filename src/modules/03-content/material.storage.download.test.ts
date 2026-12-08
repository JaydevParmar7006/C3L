import { describe, expect, test } from 'bun:test'
import { constants } from 'node:fs'
import {
  mkdtemp,
  mkdir,
  rm,
  symlink,
} from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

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

describe('Secure stored material reading', () => {
  test.skipIf(supportsSecureReading)(
    'denies retrieval when required filesystem protections are unavailable',
    async () => {
      const directory = await mkdtemp(
        join(tmpdir(), 'c3l-unsupported-'),
      )

      try {
        const file = new File(
          ['Test PDF content'],
          'lecture.pdf',
          { type: 'application/pdf' },
        )

        const saved = await saveLearningMaterial(
          file, directory,
        )

        expect(
          await Bun.file(saved.filePath).exists(),
        ).toBe(true)

        expect(
          await readStoredLearningMaterial(
            saved.storedFilename, directory,
          ),
        ).toBeNull()
      } finally {
        await rm(directory, {
          recursive: true, force: true,
        })
      }
    },
  )

  test.skipIf(!supportsSecureReading)(
    'reads exact bytes from an uploaded file',
    async () => {
      const directory = await mkdtemp(
        join(tmpdir(), 'c3l-read-'),
      )

      try {
        const original = new Uint8Array([
          37, 80, 68, 70, 0, 10, 128, 255,
        ])

        const file = new File(
          [original],
          'lecture.pdf',
          { type: 'application/pdf' },
        )

        const saved = await saveLearningMaterial(
          file, directory,
        )

        const result = await readStoredLearningMaterial(
          saved.storedFilename, directory,
        )

        expect(result).toBeInstanceOf(Uint8Array)
        expect(result).toEqual(original)
        expect(result?.byteLength).toBe(file.size)
      } finally {
        await rm(directory, {
          recursive: true, force: true,
        })
      }
    },
  )

  test('returns null for missing files', async () => {
    const directory = await mkdtemp(
      join(tmpdir(), 'c3l-missing-'),
    )

    try {
      expect(
        await readStoredLearningMaterial(
          crypto.randomUUID(), directory,
        ),
      ).toBeNull()
    } finally {
      await rm(directory, {
        recursive: true, force: true,
      })
    }
  })

  test('rejects invalid stored filenames', async () => {
    const directory = await mkdtemp(
      join(tmpdir(), 'c3l-invalid-'),
    )

    try {
      for (const name of [
        '',
        'lecture.pdf',
        'invalid-uuid',
        `${crypto.randomUUID()}.pdf`,
        ` ${crypto.randomUUID()}`,
        `${crypto.randomUUID()}\n`,
      ]) {
        expect(
          await readStoredLearningMaterial(
            name, directory,
          ),
        ).toBeNull()
      }
    } finally {
      await rm(directory, {
        recursive: true, force: true,
      })
    }
  })

  test('rejects path traversal and absolute paths', async () => {
    const directory = await mkdtemp(
      join(tmpdir(), 'c3l-traversal-'),
    )

    try {
      const id = crypto.randomUUID()

      for (const name of [
        `../${id}`,
        `../../${id}`,
        `..\\${id}`,
        `/${id}`,
        `%2e%2e%2f${id}`,
        `./${id}`,
      ]) {
        expect(
          await readStoredLearningMaterial(
            name, directory,
          ),
        ).toBeNull()
      }
    } finally {
      await rm(directory, {
        recursive: true, force: true,
      })
    }
  })

  test.skipIf(!supportsSecureReading)(
    'rejects symbolic links escaping storage',
    async () => {
      const root = await mkdtemp(
        join(tmpdir(), 'c3l-symlink-'),
      )

      try {
        const directory = join(root, 'uploads')
        await mkdir(directory)

        const outside = join(root, 'outside.txt')
        await Bun.write(outside, 'Private test content')

        const id = crypto.randomUUID()
        await symlink(outside, join(directory, id))

        expect(
          await readStoredLearningMaterial(
            id, directory,
          ),
        ).toBeNull()
      } finally {
        await rm(root, {
          recursive: true, force: true,
        })
      }
    },
  )

  test.skipIf(!supportsSecureReading)(
    'rejects symbolic links inside storage',
    async () => {
      const directory = await mkdtemp(
        join(tmpdir(), 'c3l-inner-link-'),
      )

      try {
        const target = join(
          directory, crypto.randomUUID(),
        )

        await Bun.write(target, 'Test content')

        const id = crypto.randomUUID()
        await symlink(target, join(directory, id))

        expect(
          await readStoredLearningMaterial(
            id, directory,
          ),
        ).toBeNull()
      } finally {
        await rm(directory, {
          recursive: true, force: true,
        })
      }
    },
  )

  test('rejects directories with UUID names', async () => {
    const directory = await mkdtemp(
      join(tmpdir(), 'c3l-directory-'),
    )

    try {
      const id = crypto.randomUUID()
      await mkdir(join(directory, id))

      expect(
        await readStoredLearningMaterial(
          id, directory,
        ),
      ).toBeNull()
    } finally {
      await rm(directory, {
        recursive: true, force: true,
      })
    }
  })

  test('handles a nonexistent upload directory', async () => {
    const directory = await mkdtemp(
      join(tmpdir(), 'c3l-no-directory-'),
    )

    try {
      expect(
        await readStoredLearningMaterial(
          crypto.randomUUID(),
          join(directory, 'missing'),
        ),
      ).toBeNull()
    } finally {
      await rm(directory, {
        recursive: true, force: true,
      })
    }
  })
})