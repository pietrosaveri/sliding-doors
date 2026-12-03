# Possible demo startups

Candidates for the demo startup, researched online on 3 Dec 2026. **Decided: Seizury** (see the decision log). Once one is chosen, write its brief in `server/briefs/<startup>.json` and run `npm run prep -- --brief briefs/<startup>.json` several hours before the demo: the killer monitors only report news published after they're created.

## What the demo needs from the startup

| Need | Why |
|---|---|
| Real twins that died, with websites Time Machine captured | Ghost trains, and price billboards that change on the time slider (F2–F3) |
| A mix of green and red Why-now signals | Shows the "is the killer still alive?" judgment (F5) |
| A clear pricing lesson | The Launcher turns it into CREEM tiers (F7–F8) |
| A known company for the backtest | "The method works" (F6) |
| Allowed on CREEM | [Prohibited list](https://docs.creem.io/faq/prohibited-products): no physical goods, dating, crypto, lending, banking/financing. Generative AI is restricted: it must use Customer Credits and the Moderation API ([account reviews](https://docs.creem.io/merchant-of-record/account-reviews/account-reviews)) |

## Summary

| # | Candidate | Fit for the product | Story | Main risk |
|---|---|---|---|---|
| 1 | Paid budgeting app | Best | Good | CREEM may see bank-account linking as financial services: ask, or skip bank linking |
| 2 | Seizury's diary app | Good | Best ("we lived this") | Weak price billboards (twins were free or prescription-only) |
| 3 | Virtual office for remote teams | Good | OK | Mostly red signals; not our story |
| 4 | AI meeting notes | Weak | OK | All-red signals; CREEM may treat it as generative AI |

**Recommendation:** Seizury if the team is comfortable showing it (best story, already seeded). Otherwise the budgeting app, if CREEM confirms it's fine (or use a version without bank linking).

---

## 1. A paid budgeting app ("the budget app that won't disappear")

**Twins with clear deaths**
- Mint: shut down 23 March 2024, about 3.6 million users had to move ([USA Today](https://usatoday.com/story/money/personalfinance/budget-and-spending/mint-alternatives/90051260007)).
- Level Money (bought by Capital One, shut 2017), Clarity Money (bought by Goldman Sachs, shut 2021), Simple (shut 2021), JPMorgan's Finn (2017–19) ([cappi.io](https://cappi.io/blog/dead-finance-apps-lesson-2026), [WSJ via Livemint](https://livemint.com/technology/theres-a-reason-a-killer-money-saving-app-still-doesn-t-exist-11700131307928.html)).
- Survivors that charge users: YNAB, Monarch Money, Copilot.

**Killer:** the free, ad- and referral-funded model. Mint made only $2–3 per user ([Sacra](https://sacra.com/research/why-mint-failed)).

**Why now (expected green):** people now pay about $99 a year: Monarch $99.99/yr, Copilot $95/yr, YNAB $109/yr ([Forbes](https://forbes.com/advisor/banking/alternatives-to-mint)).

**Billboards (the best of any candidate):** YNAB's own pricing page went $50/yr (Dec 2015) → $84 (2017) → $99 (2021) → $109 (Aug 2024) ([price history](https://urbudget.app/ynab/price)).

**Launcher lesson:** the free ones died, the paid ones survived; charge about €8–12 a month.

**Backtest:** Mint as of 2023-01-01 (died in 2024).

**Risk:** CREEM bans "banking/financing" services. A budgeting app is software, but bank-account linking may raise questions: ask at the CREEM workshop, or demo a version with manual entry or CSV import.

## 2. Seizury's diary app

**Hook:** our own story ("we built a seizure predictor, then: how do you sell it?"). Already seeded locally; brief ready in `server/briefs/seizury-diary.json`.

**Twins**
- Prescription digital therapeutics: Pear Therapeutics went bankrupt in April 2023, blaming insurers ([Forbes](https://forbes.com/sites/katiejennings/2023/04/07/pear-therapeutics-files-for-bankruptcy-as-ceo-blames-shortfalls-on-insurers)); Better Therapeutics shut down in March 2024; Akili was sold in 2024 ([MedCity News](https://medcitynews.com/2024/08/digital-therapeutics-reimbursement-cms-medicare-insurance-payers-clinical-trials)).
- Consumer seizure diaries: the Epilepsy Foundation's My Seizure Diary was retired in 2022 ([epilepsymate](https://epilepsymate.com/articles/my-seizure-diary-replacement)); Epsy Hub closed in May 2024 ([Epsy](https://epsyhealth.com/hcp/benefits)); Appilepsy was pulled from the App Store in February 2025.

**Killer:** nobody pays (insurers didn't reimburse; diaries were free).

**Why now (expected yellow, "weaker"):** Germany's DiGA programme lists 63 apps paid by statutory insurance, about €400M spent since 2020 ([bcaun.de](https://bcaun.de/en/insights/diga-in-numbers)), with performance-based pay since 2026 ([ubiqevents](https://ubiqevents.com/insights/europe-digital-therapeutics-reimbursement-2026)). Our live test found US Medicare billing codes since 2025, but most private plans still don't cover these apps.

**Weakness:** billboards. Prescription apps had no public prices and diaries were free, so the slider shows taglines more than prices.

**Backtest:** Pear Therapeutics as of 2022-01-01 (bankrupt in 2023).

**CREEM:** fine as wellness software (not a medical device, not a pharmacy).

## 3. Virtual office for remote teams

**Twins:** Pragli shut down in 2022 ([Biz Journals](https://bizjournals.com/sanfrancisco/news/2022/11/08/the-top-startup-fails-of-2022.html)); Teamflow pivoted to an AI agent product in 2023; Around is gone (domain parked); Microsoft Mesh was retired in 2025 ([Katmai, Oct 2026](https://katmaitech.com/blog/which-virtual-office-companies-are-still-standing)). Survivors: Gather, Kumospace, Roam.

**Killer:** offices reopened in 2022 ([Sacra](https://sacra.com/research/4m-year-discord-for-work)); big video platforms bundling.

**Why now (expected red):** the killer is mostly still alive.

**Billboards:** Gather ended its free plan on 15 Sept 2025 and now charges $12 per member per month.

**Backtest:** Teamflow as of mid-2021 (pivoted in 2023).

**Verdict:** easy for a jury to grasp, but less hopeful, and not our story.

## 4. AI meeting notes (not recommended)

**Twins:** real ones exist. Our test run on 3 Dec found Vowel, Xembly, Clarke.ai and Clearword (dead) and Superpowered (pivoted), with captured websites.

**Killer still alive:** Zoom's AI notes come at no extra cost with paid Zoom plans, Microsoft and Google bundle theirs ([Scribbl](https://scribbl.co/post/zoom-ai-companion)). Signals would be all red.

**CREEM:** may count as generative AI → needs Customer Credits and the Moderation API.

---

## Decision log

| Date | Decision | By |
|---|---|---|
| 3 Dec 2026 | **Seizury** (prediction + SeizuryDiary), see `server/briefs/seizury.json`. Prediction twins replace the diary-only ones: NeuroVista, Seer Medical, Epilert, MyEpi, Inepilepsy, Epsy | Team |
