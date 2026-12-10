ALTER TABLE `fee_structures`
    ADD COLUMN `student_id` VARCHAR(36) NULL,
    ADD INDEX `fee_structures_student_id_idx` (`student_id`),
    ADD CONSTRAINT `fee_structures_student_id_fkey`
        FOREIGN KEY (`student_id`) REFERENCES `student`(`id`)
        ON DELETE CASCADE ON UPDATE CASCADE;
