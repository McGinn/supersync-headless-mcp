// Existing date fixtures were written for Asia/Tokyo. Pin the suite to it so
// results do not depend on the developer's or CI runner's local timezone.
process.env.SP_TIMEZONE='Asia/Tokyo';
