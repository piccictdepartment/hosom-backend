-- Question bank, exam sections with structured (written) questions, and dynamic grading.
-- Already applied to the local dev database with `prisma db push`; run this on other databases.

-- Sections inside a paper (Section A: multiple choice, Section B: structured, ...)
CREATE TABLE IF NOT EXISTS `assessment_sections` (
  `id` varchar(191) NOT NULL,
  `assessment_id` varchar(191) NOT NULL,
  `order` int NOT NULL,
  `title` varchar(160) NOT NULL,
  `instructions` text NULL,
  PRIMARY KEY (`id`),
  KEY `assessment_sections_assessment_id_order_idx` (`assessment_id`, `order`),
  CONSTRAINT `assessment_sections_assessment_id_fkey` FOREIGN KEY (`assessment_id`) REFERENCES `assessments` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Questions: type, section and a marking guide for written answers
ALTER TABLE `assessment_questions`
  ADD COLUMN `answer_guide` text NULL,
  ADD COLUMN `section_id` varchar(191) NULL,
  ADD COLUMN `type` enum('MCQ','STRUCTURED') NOT NULL DEFAULT 'MCQ',
  ADD KEY `assessment_questions_section_id_idx` (`section_id`),
  ADD CONSTRAINT `assessment_questions_section_id_fkey` FOREIGN KEY (`section_id`) REFERENCES `assessment_sections` (`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- Attempts: written answers waiting for the lecturer
ALTER TABLE `assessment_attempts`
  ADD COLUMN `marked_at` datetime(3) NULL,
  ADD COLUMN `marked_by_id` varchar(191) NULL,
  ADD COLUMN `needs_marking` tinyint(1) NOT NULL DEFAULT 0;

-- Answers: the written text, the lecturer's comment and when it was marked
ALTER TABLE `assessment_answers`
  ADD COLUMN `feedback` text NULL,
  ADD COLUMN `marked_at` datetime(3) NULL,
  ADD COLUMN `text_answer` longtext NULL;

-- Question bank: questions kept per course for reuse
CREATE TABLE IF NOT EXISTS `question_bank_items` (
  `id` varchar(191) NOT NULL,
  `course_id` varchar(191) NOT NULL,
  `created_by_id` varchar(191) NOT NULL,
  `type` enum('MCQ','STRUCTURED') NOT NULL DEFAULT 'MCQ',
  `text` text NOT NULL,
  `marks` double NOT NULL DEFAULT 1,
  `explanation` text NULL,
  `answer_guide` text NULL,
  `choices` json NULL,
  `topic` varchar(120) NULL,
  `difficulty` enum('EASY','MEDIUM','HARD') NULL,
  `times_used` int NOT NULL DEFAULT 0,
  `created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updated_at` datetime(3) NOT NULL,
  PRIMARY KEY (`id`),
  KEY `question_bank_items_course_id_type_idx` (`course_id`, `type`),
  KEY `question_bank_items_created_by_id_idx` (`created_by_id`),
  CONSTRAINT `question_bank_items_course_id_fkey` FOREIGN KEY (`course_id`) REFERENCES `courses` (`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `question_bank_items_created_by_id_fkey` FOREIGN KEY (`created_by_id`) REFERENCES `users` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Grading split: one school default row (course_id NULL) plus optional per-course overrides
CREATE TABLE IF NOT EXISTS `grading_schemes` (
  `id` varchar(191) NOT NULL,
  `course_id` varchar(191) NULL,
  `assignments_weight` double NOT NULL,
  `quizzes_weight` double NOT NULL,
  `exams_weight` double NOT NULL,
  `pass_mark` double NOT NULL DEFAULT 50,
  `bands` json NULL,
  `notes` text NULL,
  `updated_by_id` varchar(191) NULL,
  `created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updated_at` datetime(3) NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `grading_schemes_course_id_key` (`course_id`),
  KEY `grading_schemes_updated_by_id_idx` (`updated_by_id`),
  CONSTRAINT `grading_schemes_course_id_fkey` FOREIGN KEY (`course_id`) REFERENCES `courses` (`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `grading_schemes_updated_by_id_fkey` FOREIGN KEY (`updated_by_id`) REFERENCES `users` (`id`) ON DELETE SET NULL ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
