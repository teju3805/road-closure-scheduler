# RoadWise: Road Closure Analytics & Low-Disruption Roadwork Scheduler

**When is the best time to close a road?**

This project analyses millions of US road construction and closure events (2016–2021) to find
**when** and **where** closures happen and **how long** they last. It then uses machine learning to
**recommend the time slots that cause the least disruption** when a city plans new roadwork.

**Live demo:** https://road-closure-scheduler-web.vercel.app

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

Run on the full Kaggle dataset (all 50 states).

| | Result |
|---|---|
| Records | 6,170,627 raw → **5,605,583** after cleaning, 50 states, 22,115 cities, Feb 2016 – Dec 2021 |
| Busiest states | Florida (708k), New York (534k), California (534k), Pennsylvania, Arizona |
| Busiest cities | Phoenix AZ (225k), New York NY (154k), Miami FL (151k), Brooklyn NY, Chicago IL |
| When | Most closures start around **09:00**; busiest month is **October**; median closure length **6 h** |
| Hotspots | **354** of 10,417 grid cells (0.25°) are statistical hotspots (z ≥ 1.96) |
| Forecast (test = 2021) | **SARIMA MAPE 27.5%** vs. seasonal-naive 49.3% |
| Duration model | **Random Forest R² = 0.474**, median error **3.2 h** (Linear Regression R² 0.142, median baseline −0.03) |
| Top features | Year, start hour, month, longitude, latitude, city activity |
| Example (Phoenix, July) | Best: Sun / Sat / Tue **23:00**. Worst: weekday **16:00–17:00** (evening rush hour) |

### Key finding: the data changes a lot over time

Closures recorded per year grew from 139k (2016) to 2.9M (2021), and the median closure length moved from
6 h (2016) to 63 h (2019) to 2.3 h (2021) as data sources changed. A model trained on 2016–2020 and tested on 2021
did worse than a simple median guess (R² −0.79). Adding **Year** as a feature and using a random split fixed this
(R² 0.474). The scheduler predicts for the most recent year (2021).

![Forecast](figures/07_forecast.png)
![Feature importance](figures/08_feature_importance.png)

## Dataset

**US Road Construction and Closures (2016–2021)** by Sobhan Moosavi et al.,
https://www.kaggle.com/datasets/sobhanmoosavi/us-road-construction-and-closures

> A. Karimi Monsefi, S. Moosavi, R. Ramnath. *Will there be a construction? Predicting road constructions based on
> heterogeneous spatiotemporal data.* 2022. arXiv:2209.06813

## Acknowledgements

Topic inspired by the *Advanced Spatio-Temporal Road Closure Analytics System* by Rishik Patha,
K. Jitin Venkata Sai and Mopuri Abhiram (IIIT Bangalore), shared with permission. The code, the roadwork scheduler
and the web app in this repository are a separate implementation.
