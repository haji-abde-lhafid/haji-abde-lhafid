// @ts-check
import { computeStreaks } from '../fetch.mjs';
import { createRng } from './svg.mjs';

/**
 * Build deterministic sample GitHub dataset used strictly when profile/data/github.json is absent.
 * Cards rendering this data always display a visible "Sample data" badge.
 */
export function buildSampleGithubData() {
  const rng = createRng(20260417);
  const totalWeeks = 53;
  const endDate = new Date(Date.UTC(2026, 11, 16));
  const startDate = new Date(endDate.getTime() - (totalWeeks * 7 - 1) * 86_400_000);
  // Align start to Sunday so weekday 0..6 lines up with GitHub's calendar.
  startDate.setUTCDate(startDate.getUTCDate() - startDate.getUTCDay());

  /** @type {Array<Array<{ date: string, weekday: number, contributionCount: number, contributionLevel: string }>>} */
  const weeks = [];
  let totalContributions = 0;

  // Seed a distinct 21-day sample longest streak around week 28..31 and a 6-day current streak.
  for (let w = 0; w < totalWeeks; w += 1) {
    const week = [];
    for (let d = 0; d < 7; d += 1) {
      const idx = w * 7 + d;
      const dateObj = new Date(startDate.getTime() + idx * 86_400_000);
      const iso = dateObj.toISOString().slice(0, 10);

      let count = 0;
      if (idx >= 198 && idx <= 218) {
        count = 4 + Math.floor(rng() * 9);
      } else if (idx >= totalWeeks * 7 - 6) {
        count = 2 + Math.floor(rng() * 6);
      } else {
        const roll = rng();
        if (roll > 0.78) count = 6 + Math.floor(rng() * 8);
        else if (roll > 0.56) count = 3 + Math.floor(rng() * 4);
        else if (roll > 0.36) count = 1 + Math.floor(rng() * 2);
      }

      const level =
        count === 0
          ? 'NONE'
          : count <= 2
            ? 'FIRST_QUARTILE'
            : count <= 5
              ? 'SECOND_QUARTILE'
              : count <= 9
                ? 'THIRD_QUARTILE'
                : 'FOURTH_QUARTILE';

      totalContributions += count;
      week.push({
        date: iso,
        weekday: d,
        contributionCount: count,
        contributionLevel: level,
      });
    }
    weeks.push(week);
  }

  const flatDays = weeks.flat();
  const streaks = computeStreaks(flatDays);

  return {
    isSample: true,
    stats: {
      commits: 642,
      prs: 38,
      issues: 19,
      stars: 24,
      repos: 12,
      followers: 18,
    },
    calendar: {
      totalContributions,
      weeks,
    },
    streaks,
    languages: [
      { name: 'TypeScript', color: '#3178C6', bytes: 42000, percent: 42 },
      { name: 'JavaScript', color: '#F1E05A', bytes: 21000, percent: 21 },
      { name: 'PHP', color: '#4F5D95', bytes: 15000, percent: 15 },
      { name: 'Shell', color: '#89E051', bytes: 11000, percent: 11 },
      { name: 'Python', color: '#3572A5', bytes: 7000, percent: 7 },
      { name: 'CSS', color: '#563D7C', bytes: 4000, percent: 4 },
    ],
  };
}

