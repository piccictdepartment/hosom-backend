-- Grading schemes belong to an academic year or semester, with optional course overrides.

ALTER TABLE `grading_schemes`
  ADD COLUMN `scope_key` varchar(120) NULL AFTER `id`,
  ADD COLUMN `academic_year_id` varchar(191) NULL AFTER `scope_key`,
  ADD COLUMN `term_id` varchar(191) NULL AFTER `academic_year_id`;

UPDATE `grading_schemes`
SET `scope_key` = CASE
  WHEN `course_id` IS NULL THEN 'school'
  ELSE CONCAT('course:', `course_id`)
END
WHERE `scope_key` IS NULL;

ALTER TABLE `grading_schemes`
  MODIFY `scope_key` varchar(120) NOT NULL,
  DROP INDEX `grading_schemes_course_id_key`,
  ADD UNIQUE KEY `grading_schemes_scope_key_key` (`scope_key`),
  ADD KEY `grading_schemes_academic_year_id_idx` (`academic_year_id`),
  ADD KEY `grading_schemes_term_id_idx` (`term_id`),
  ADD KEY `grading_schemes_course_id_idx` (`course_id`),
  ADD CONSTRAINT `grading_schemes_academic_year_id_fkey` FOREIGN KEY (`academic_year_id`) REFERENCES `academic_years` (`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  ADD CONSTRAINT `grading_schemes_term_id_fkey` FOREIGN KEY (`term_id`) REFERENCES `academic_periods` (`id`) ON DELETE CASCADE ON UPDATE CASCADE;
