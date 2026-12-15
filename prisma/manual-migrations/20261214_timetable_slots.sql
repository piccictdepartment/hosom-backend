-- Timetable: weekly class sessions and dated exams, built by the Head of HOSOM and published to students.
CREATE TABLE `timetable_slots` (
  `id` VARCHAR(191) NOT NULL,
  `academic_year_id` VARCHAR(191) NOT NULL,
  `class_id` VARCHAR(191) NOT NULL,
  `kind` ENUM('CLASS', 'EXAM') NOT NULL DEFAULT 'CLASS',
  `day_of_week` INTEGER NULL,
  `exam_date` DATE NULL,
  `start_time` VARCHAR(5) NOT NULL,
  `end_time` VARCHAR(5) NOT NULL,
  `venue` VARCHAR(120) NULL,
  `mode` ENUM('IN_PERSON', 'ONLINE', 'HYBRID') NOT NULL DEFAULT 'IN_PERSON',
  `meeting_url` VARCHAR(500) NULL,
  `lecturer_id` VARCHAR(191) NULL,
  `notes` VARCHAR(500) NULL,
  `status` ENUM('DRAFT', 'PUBLISHED') NOT NULL DEFAULT 'DRAFT',
  `published_at` DATETIME(3) NULL,
  `created_by_id` VARCHAR(191) NULL,
  `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updated_at` DATETIME(3) NOT NULL,
  INDEX `timetable_slots_academic_year_id_status_idx`(`academic_year_id`, `status`),
  INDEX `timetable_slots_class_id_idx`(`class_id`),
  INDEX `timetable_slots_lecturer_id_idx`(`lecturer_id`),
  INDEX `timetable_slots_created_by_id_idx`(`created_by_id`),
  PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

ALTER TABLE `timetable_slots`
  ADD CONSTRAINT `timetable_slots_academic_year_id_fkey` FOREIGN KEY (`academic_year_id`) REFERENCES `academic_years`(`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  ADD CONSTRAINT `timetable_slots_class_id_fkey` FOREIGN KEY (`class_id`) REFERENCES `academic_year_classes`(`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  ADD CONSTRAINT `timetable_slots_lecturer_id_fkey` FOREIGN KEY (`lecturer_id`) REFERENCES `users`(`id`) ON DELETE SET NULL ON UPDATE CASCADE,
  ADD CONSTRAINT `timetable_slots_created_by_id_fkey` FOREIGN KEY (`created_by_id`) REFERENCES `users`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;
