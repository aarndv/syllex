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

// One message for each completed 2% milestone, from 0% through 100%.
const YEAR_PROGRESS_MESSAGES = [
  "A new year is opening. Start with one small step.",
  "The first pages are written. Keep your momentum gentle.",
  "A little progress is still progress. Stay curious.",
  "You've begun building this year's story. Keep going.",
  "Small routines are starting to add up.",
  "One tenth of the year is behind you. What will you learn next?",
  "There is still plenty of room to try something new.",
  "Your steady effort is shaping the months ahead.",
  "A good time to revisit a goal and take the next step.",
  "Every focused session leaves a mark.",
  "One fifth of the year complete. Keep showing up.",
  "Keep the habits that help, and adjust the ones that don't.",
  "The year is finding its rhythm. Make it yours.",
  "A fresh milestone calls for a fresh bit of focus.",
  "You've made it this far. Give your next goal some attention.",
  "Nearly a third of the year has passed. Take stock of your wins.",
  "Progress can be quiet. It still counts.",
  "There is time to change course and keep moving.",
  "Bring what you've learned into the next chapter.",
  "A little consistency can carry you a long way.",
  "Two fifths of the year complete. Keep your priorities close.",
  "Pause, breathe, and choose your next useful step.",
  "The work you've done so far is a foundation.",
  "Keep making space for the things that matter to you.",
  "The halfway point is near. Finish this stretch with care.",
  "Half the year complete. A good moment to reflect and reset.",
  "The second half begins with whatever you do today.",
  "A new stretch of the year is yours to shape.",
  "Keep learning, even when progress feels slow.",
  "Your next small win is worth the effort.",
  "Three fifths of the year complete. Keep moving at your pace.",
  "Look back at how far you've come, then look ahead.",
  "There's still time for a meaningful new beginning.",
  "Stay with the work that moves you forward.",
  "Each day gives you another chance to practice.",
  "Seven tenths of the year complete. What deserves your focus now?",
  "The year is moving on, and so are you.",
  "Give yourself credit for the steps you've taken.",
  "Keep your next goal clear and manageable.",
  "A thoughtful finish starts with today's choices.",
  "Four fifths of the year complete. Make these days count.",
  "There's room to finish strong without rushing.",
  "Return to what matters and take one step toward it.",
  "Your effort today can make the final stretch easier.",
  "The closing chapters are taking shape. Keep going.",
  "Nine tenths of the year complete. Notice what you've grown.",
  "A little time remains for one more meaningful step.",
  "Carry your best habits through the final stretch.",
  "The year is nearly complete. Be proud of what you've learned.",
  "Almost there. Give this year a thoughtful finish.",
  "A full year complete. Take what you've learned into the next one.",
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
    const progress = Math.min(100, Math.max(0, ((now.getTime() - yearStart) / (nextYearStart - yearStart)) * 100));
    const percent = progress.toFixed(1);
    const milestone = Math.min(50, Math.floor(progress / 2));

    const dateOptions: Intl.DateTimeFormatOptions = {
      weekday: "long",
      month: "short",
      day: "numeric",
    };
    const dateStr = now.toLocaleDateString(undefined, dateOptions);

    return {
      greeting: greetingStr,
      formattedDate: dateStr,
      yearProgress: (settings.yearProgressGreeting.trim() || `${milestone * 2}% of the year complete — ${YEAR_PROGRESS_MESSAGES[milestone]}`).replace(/\{percent\}/g, percent),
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

