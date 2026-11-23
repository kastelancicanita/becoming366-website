/**
 * Suggests five delivery dates for a free collection.
 * Does not create a birthday collection and does not contact the server.
 *
 * Dates are stored at 12:00 UTC, the same instant the letter date picker uses.
 * 29 February in a year that is not a leap year becomes 28 February.
 * It does not roll forward to 1 March.
 */
(function (root, factory) {
  var api = factory();
  if (typeof module === "object" && module.exports) {
    module.exports = api;
  }
  root.LvConsecutiveDates = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  var COUNT = 5;

  function isLeapYear(year) {
    return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
  }

  function daysInMonth(year, month) {
    if (month === 2) return isLeapYear(year) ? 29 : 28;
    if (month === 4 || month === 6 || month === 9 || month === 11) return 30;
    return 31;
  }

  function isoAtUtcNoon(year, month, day) {
    var m = String(month).padStart(2, "0");
    var d = String(day).padStart(2, "0");
    return year + "-" + m + "-" + d + "T12:00:00.000Z";
  }

  /**
   * @param {string} startYmd YYYY-MM-DD
   * @param {Date} now
   */
  function fiveConsecutiveYears(startYmd, now) {
    var match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(startYmd || ""));
    if (!match) return { ok: false, code: "invalid_date" };
    var year = Number(match[1]);
    var month = Number(match[2]);
    var day = Number(match[3]);
    if (month < 1 || month > 12 || day < 1 || day > daysInMonth(year, month)) {
      return { ok: false, code: "invalid_date" };
    }
    if (year + COUNT - 1 > 9999) return { ok: false, code: "invalid_date" };

    var dates = [];
    var adjusted = false;
    var clock = now instanceof Date ? now : new Date();
    for (var i = 0; i < COUNT; i++) {
      var nextYear = year + i;
      var nextDay = day;
      if (month === 2 && day === 29 && !isLeapYear(nextYear)) {
        nextDay = 28;
        adjusted = true;
      }
      var iso = isoAtUtcNoon(nextYear, month, nextDay);
      if (new Date(iso).getTime() <= clock.getTime()) {
        return { ok: false, code: "date_not_future" };
      }
      dates.push(iso);
    }
    return { ok: true, dates: dates, adjusted: adjusted };
  }

  return {
    fiveConsecutiveYears: fiveConsecutiveYears,
  };
});
