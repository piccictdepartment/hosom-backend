-- Structured questions can set how many answer lines a student is given.

ALTER TABLE `assessment_questions`
  ADD COLUMN `answer_lines` int NULL AFTER `answer_guide`;

ALTER TABLE `question_bank_items`
  ADD COLUMN `answer_lines` int NULL AFTER `answer_guide`;
