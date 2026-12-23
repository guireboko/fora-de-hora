// Small date helpers with one classic mistake each, and one that is right.
exports.sameDayNextMonth = (date) => {
  const next = new Date(date);
  next.setMonth(next.getMonth() + 1);
  return next;
};
exports.tomorrow = (date) => new Date(date.getTime() + 24 * 60 * 60 * 1000);
exports.dayKey = (date) => date.toISOString().slice(0, 10);
exports.daysInMonth = (date) => new Date(date.getFullYear(), date.getMonth() + 1, 0).getDate();
exports.COUPON_EXPIRES = new Date("2028-01-15T00:00:00Z");
