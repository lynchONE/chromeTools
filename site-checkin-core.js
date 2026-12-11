const siteCheckin = (() => {
  const projects = [
    { id: "workbuddy", name: "WorkBuddy", url: "https://www.workbuddy.cn/", description: "Buddy 加油站每日积分" },
    { id: "nodeseek", name: "NodeSeek", url: "https://www.nodeseek.com/board", description: "论坛每日签到（固定奖励）" }
  ];
  const settingsKey = id => `quiet-play:site-checkin-settings:${id}`;
  const resultKey = id => `quiet-play:site-checkin-result:${id}`;
  const sanitizeSettings = settings => ({
    enabled: settings?.enabled === true,
    time: /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(settings?.time) ? settings.time : "09:40"
  });

  function clock(now = Date.now()) {
    const [day, time] = new Date(now + 8 * 60 * 60 * 1000).toISOString().split("T");
    return { day, time: time.slice(0, 5) };
  }

  const isDone = result => result?.status === "signed" || result?.status === "already";
  const isDoneToday = (result, day = clock().day) => isDone(result) && result.day === day;
  const isDue = (settings, result, now = clock()) => settings.enabled &&
    now.time >= settings.time && !(result?.autoDay === now.day && result.autoTime === settings.time) &&
    !isDoneToday(result, now.day);

  return { projects, settingsKey, resultKey, sanitizeSettings, clock, isDone, isDoneToday, isDue };
})();
