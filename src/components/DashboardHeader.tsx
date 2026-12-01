import React, { useMemo } from "react";
import type { AppSettings } from "./SettingsModal";
import "./DashboardHeader.css";

const MORNING_GREETINGS = [
  "Good morning! Ready for a productive study session?",
  "Rise and shine! Time to conquer your course modules.",
  "Top of the morning! Let's make today count.",
  "Good morning! A fresh start and a clear mind for learning.",
  "Early bird gets the grade! Welcome back to your workspace.",
  "Good morning! Grab your tea or coffee and let's dive in.",
];

const AFTERNOON_GREETINGS = [
  "Good afternoon! Hope your day of learning is going smoothly.",
  "Welcome back! Ready for an engaging afternoon study block?",
  "Good afternoon! Keep up the great study momentum.",
  "Afternoon greetings! Time to make steady progress on your modules.",
  "Good afternoon! Stay focused and finish today strong.",
  "Halfway through the day! Happy studying and welcome back.",
];

const EVENING_GREETINGS = [
  "Good evening! Time to settle in for focused reading.",
  "Welcome back this evening! Ready to review your key subjects?",
  "Good evening! Excellent effort putting in work tonight.",
  "Evening greetings! Wrapping up another solid day of learning.",
  "Good evening! Step by step, page by page—you've got this.",
  "Good evening! Let's solidify today's course concepts.",
];

const NIGHT_GREETINGS = [
  "Burning the midnight oil? Welcome back, night owl!",
  "Late night study session! Keep up the dedication, but rest well soon.",
  "Working hard into the night! Good luck with your late review.",
  "Quiet night, focused mind. Welcome back to your study vault.",
  "Good night! Deep work flows best in the quiet of the night.",
  "Nighttime dedication! Every slide and page gets you closer to your goal.",
];

function getTimeOfDay(hour: number): "morning" | "afternoon" | "evening" | "night" {
  if (hour >= 5 && hour < 12) return "morning";
  if (hour >= 12 && hour < 17) return "afternoon";
  if (hour >= 17 && hour < 21) return "evening";
  return "night";
}

function getRandomItem<T>(items: T[]): T {
  return items[Math.floor(Math.random() * items.length)];
}

export const DashboardHeader: React.FC<{ settings: AppSettings }> = ({ settings }) => {
  const { greeting, formattedDate, yearProgress } = useMemo(() => {
    const now = new Date();
    const hour = now.getHours();
    const timeOfDay = getTimeOfDay(hour);

    let greetingsList: string[];
    switch (timeOfDay) {
      case "morning":
        greetingsList = MORNING_GREETINGS;
        break;
      case "afternoon":
        greetingsList = AFTERNOON_GREETINGS;
        break;
      case "evening":
        greetingsList = EVENING_GREETINGS;
        break;
      case "night":
        greetingsList = NIGHT_GREETINGS;
        break;
    }

    const customGreetings = settings.customGreetings.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
    const greetingStr = getRandomItem(customGreetings.length ? customGreetings : greetingsList);
    const yearStart = new Date(now.getFullYear(), 0, 1).getTime();
    const nextYearStart = new Date(now.getFullYear() + 1, 0, 1).getTime();
    const percent = (((now.getTime() - yearStart) / (nextYearStart - yearStart)) * 100).toFixed(1);

    const dateOptions: Intl.DateTimeFormatOptions = {
      weekday: "long",
      month: "short",
      day: "numeric",
    };
    const dateStr = now.toLocaleDateString(undefined, dateOptions);

    return {
      greeting: greetingStr,
      formattedDate: dateStr,
      yearProgress: (settings.yearProgressGreeting.trim() || "{percent}% of the year complete").replace(/\{percent\}/g, percent),
    };
  }, [settings.customGreetings, settings.yearProgressGreeting]);

  return (
    <div className="dashboard-header-card book-spine-header-card">
      <div className="spine-book-ridge-left" />
      <div className="spine-book-ridge-right" />
      <div className="spine-foil-bar top" />
      <div className="spine-foil-bar bottom" />

      <div className="dashboard-header-main">
        <div className="dashboard-badge-row">
          <span className="dashboard-date-text">{formattedDate}</span>
        </div>
        {settings.showGreetings && <h2 className="dashboard-greeting-title">{greeting}</h2>}
        {settings.showYearProgressGreeting && <p className="dashboard-year-progress">{yearProgress}</p>}
      </div>

    </div>
  );
};

