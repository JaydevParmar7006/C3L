
import { mkdir, open, realpath } from 'node:fs/promises'
import { join, dirname } from 'node:path'
import { constants } from 'node:fs'

// Store uploaded files in a local folder.
// This location can be configured for testing or deployment.
const uploadDirectory =
  process.env.C3L_CONTENT_UPLOAD_DIR ??
  join(import.meta.dir, '.c3l-content-uploads')

// Save an uploaded file and return its storage details.
export async function saveLearningMaterial(file: File, directory = uploadDirectory) {
  // Create the upload folder if it does not exist.
  await mkdir(directory, { recursive: true })

  // Generate a unique name to avoid overwriting another file.
  const storedFilename = crypto.randomUUID()

  // Build the full path for the new file.
  const filePath = join(directory, storedFilename)

  // Save the actual file contents to disk.
  await Bun.write(filePath, file)

  // Return the information needed to find the saved file.
  return {
    storedFilename,
    filePath,
  }
}

/**
 * Read a stored learning material from the trusted upload directory.
 *
 * Only server-generated UUID filenames are accepted.
 * The directory argument must come from trusted server configuration.
 * Returns null when the file cannot be safely read.
 */
export async function readStoredLearningMaterial(
  storedFilename: string,
  directory = uploadDirectory,
): Promise<Uint8Array | null> {
  const uuidPattern =
    /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/

  if (
    typeof storedFilename !== 'string' ||
    storedFilename.length !== 36 ||
    !uuidPattern.test(storedFilename)
  ) {
    return null
  }

   // Fail closed when the runtime cannot provide the required
  // filesystem protections. Windows retrieval remains disabled
  // until a secure Windows-compatible solution is verified.
  if (
    process.platform === 'win32' ||
    !Number.isInteger(constants.O_NOFOLLOW) ||
    constants.O_NOFOLLOW <= 0 ||
    !Number.isInteger(constants.O_NONBLOCK) ||
    constants.O_NONBLOCK <= 0
  ) {
    return null
  }

  try {
    const trustedDirectory = await realpath(directory)
    const filePath = join(trustedDirectory, storedFilename)

    const resolvedPath = await realpath(filePath)

    if (
      dirname(resolvedPath) !== trustedDirectory ||
      resolvedPath !== filePath
    ) {
      return null
    }

    const handle = await open(
      filePath,
      constants.O_RDONLY |
        constants.O_NOFOLLOW |
        constants.O_NONBLOCK,
    )

    try {
      const stats = await handle.stat()

      if (!stats.isFile()) {
        return null
      }

      return new Uint8Array(await handle.readFile())
    } finally {
      await handle.close()
    }
  } catch {
    return null
  }
}
