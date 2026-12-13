ALTER TABLE `planned_items` ADD `match_remainder_choice` text
  CONSTRAINT `planned_items_match_remainder_choice` CHECK (`match_remainder_choice` IN ('keep', 'close'));
