# RoadWise: Road Closure Analytics & Low-Disruption Roadwork Scheduler

**When is the best time to close a road?**

This project analyses millions of US road construction and closure events (2016–2021) to find
**when** and **where** closures happen and **how long** they last. It then uses machine learning to
**recommend the time slots that cause the least disruption** when a city plans new roadwork.

**Live demo:** _add your Vercel link here_

<!-- After deploying, save a screenshot of the scheduler as figures/screenshot_scheduler.png and uncomment:
![Scheduler](figures/screenshot_scheduler.png) -->

---

## Problem

Road closures cause traffic jams, delays and lost time. Cities have to schedule roadwork somewhere in the week,
but a closure that starts at 8 AM on a Monday in a busy city hurts far more than one that starts at 11 PM on a Saturday.
Existing analyses describe closure patterns, but they don't turn them into a **scheduling recommendation**.

## What this project does

1. **When?** Closure counts and median durations by hour, weekday, month and year.
2. **Where?** Hotspot detection on a 0.25° lat/lng grid (z-score of closure density), shown on an interactive map.
3. **Forecast:** monthly closure counts forecast with **SARIMA**, compared against a seasonal-naive baseline (MAPE).
4. **Duration model:** a **Random Forest** predicts how long a closure will last from its start time, location,
   nearby road features (junctions, signals…) and weather. It's compared with Linear Regression and a median baseline,
   using a random 80/20 split with Year as a feature. (A strict "train on 2016–2020, test on 2021" split fails here:
   the data sources grew about 20× over the years, so 2021 closures look different from earlier years. This is a
   distribution shift, and the model scored worse than a simple median guess under that split.)
5. **Roadwork scheduler (main contribution):** for each of the busiest cities, the model predicts the closure
   duration for every **month × weekday × hour** slot. The web app combines this with existing roadwork activity
   and a typical traffic curve into a **disruption score**, then shows the best and worst time slots and a heatmap.
   Users can change the weights live.

### Disruption score

```
score = wD × predicted duration (scaled 0–1 within city & month)
      + wA × existing roadwork activity in that slot (0–1)
      + wT × typical urban traffic level for that hour (0–1, standard assumption)
```
(The score is divided by wD + wA + wT, so it always lies between 0 and 1. Lower = less disruption.)

## Tech stack

| Part | Tech |
|---|---|
| Data processing | Python, pandas, NumPy |
| Machine learning | scikit-learn (Random Forest, Linear Regression) |
| Forecasting | statsmodels (SARIMA) |
| Charts for report | Matplotlib |
| Web app | HTML, CSS, JavaScript, Chart.js, Leaflet (map) |
| Hosting | Vercel (static site) |

## Project structure

```
pipeline/build.py        whole analysis: load → clean → features → EDA → hotspots → forecast → model → scheduler
tools/make_test_data.py  creates a small FAKE file with the same columns (only for testing the code)
web/                     the website deployed on Vercel
  index.html, style.css, app.js
  data/                  JSON produced by the pipeline (summary, hotspots, scheduler)
figures/                 PNG charts for the report (produced by the pipeline)
results/                 CSV result tables (produced by the pipeline)
data/                    put the Kaggle CSV here (NOT uploaded to GitHub, it's too big)
```

## How to run

```bash
pip install -r requirements.txt

# Downloads the dataset with kagglehub (first run only) and runs the whole pipeline
python pipeline/build.py
python pipeline/build.py --states FL CA TX AZ        # faster, fewer states
python pipeline/build.py --input data/US_Closures.csv  # if you downloaded the CSV yourself

# 3. Preview the website locally
cd web
python -m http.server 8000      # then open http://localhost:8000
```

## Results

_Fill in after running on the real data (numbers are printed by the pipeline and saved in `results/`):_

| | Result |
|---|---|
| Records after cleaning | |
| Forecast: SARIMA MAPE vs seasonal naive | |
| Duration model: Random Forest R² / median error | |
| Busiest state / city | |
| Example recommendation (city, month → best slot) | |

## Dataset

**US Road Construction and Closures (2016–2021)** by Sobhan Moosavi et al.,
https://www.kaggle.com/datasets/sobhanmoosavi/us-road-construction-and-closures

> A. Karimi Monsefi, S. Moosavi, R. Ramnath. *Will there be a construction? Predicting road constructions based on
> heterogeneous spatiotemporal data.* 2022. arXiv:2209.06813

## Acknowledgements

Topic inspired by the *Advanced Spatio-Temporal Road Closure Analytics System* by Rishik Patha,
K. Jitin Venkata Sai and Mopuri Abhiram (IIIT Bangalore), shared with permission. The code, the roadwork scheduler
and the web app in this repository are a separate implementation.
