
/**
 * Module 3: Content Management
 * Sprint 3: Learning Material Service
 *
 * Handles persistent learning-material metadata.
 * Supports an injectable SQLite database for
 * production, demonstration and testing environments.
 */

import type { Database } from 'bun:sqlite'

import {
  getMaterialsFromDatabase,
  getModulesFromDatabase,
  saveMaterialToDatabase,
} from './content.database'

import { getContentDatabase } from './module.service'

import type { LearningMaterial } from './material.model'

/**
 * Save metadata after a successful file upload.
 *
 * Verify that the parent module belongs to
 * the requested course before saving.
 */
export function saveLearningMaterialMetadata(
  material: LearningMaterial,
  database: Database = getContentDatabase(),
): LearningMaterial {
  const parentModule = getModulesFromDatabase(
    database,
    material.courseId,
  ).find((module) => module.id === material.moduleId)

  if (!parentModule) {
    throw new Error('Learning module not found')
  }

  saveMaterialToDatabase(database, material)

  return { ...material }
}

/**
 * Retrieve learning-material metadata for a module.
 *
 * Both course and module ownership are checked.
 * API callers must perform authorization before
 * calling this internal service.
 */
export function getLearningMaterialsByModule(
  courseId: string,
  moduleId: string,
  database: Database = getContentDatabase(),
): LearningMaterial[] {
  if (typeof courseId !== 'string' || !courseId.trim()) {
    throw new Error('Course ID is required')
  }

  if (typeof moduleId !== 'string' || !moduleId.trim()) {
    throw new Error('Module ID is required')
  }

  const normalizedCourseId = courseId.trim()
  const normalizedModuleId = moduleId.trim()

  const parentModule = getModulesFromDatabase(
    database,
    normalizedCourseId,
  ).find((module) => module.id === normalizedModuleId)

  if (!parentModule) {
    throw new Error('Learning module not found')
  }

  return getMaterialsFromDatabase(
    database,
    normalizedCourseId,
    normalizedModuleId,
  )
}

/**
 * Retrieve a specific learning material within its course and module.
 *
 * Returns null when no matching material exists.
 * API callers must perform authorization before calling this helper.
 */
export function getLearningMaterialById(
  courseId: string,
  moduleId: string,
  materialId: string,
  database: Database = getContentDatabase(),
): LearningMaterial | null {
  if (
    typeof courseId !== 'string' || !courseId.trim() ||
    typeof moduleId !== 'string' || !moduleId.trim() ||
    typeof materialId !== 'string' || !materialId.trim()
  ) {
    return null
  }

  const normalizedCourseId = courseId.trim()
  const normalizedModuleId = moduleId.trim()
  const normalizedMaterialId = materialId.trim()

  const parentModule = getModulesFromDatabase(
    database,
    normalizedCourseId,
  ).find((module) => module.id === normalizedModuleId)

  if (!parentModule) {
    return null
  }

  const materials = getMaterialsFromDatabase(
    database,
    normalizedCourseId,
    normalizedModuleId,
  )

  return materials.find(
    (material) => material.id === normalizedMaterialId,
  ) ?? null
}
