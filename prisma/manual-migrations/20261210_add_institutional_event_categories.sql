ALTER TABLE `institutional_events`
  ADD COLUMN `category` ENUM('ACADEMIC', 'STUDENT', 'STAFF', 'GRADUATION', 'GENERAL', 'OTHER')
    NOT NULL DEFAULT 'GENERAL',
  ADD INDEX `institutional_events_category_starts_at_idx` (`category`, `starts_at`);
