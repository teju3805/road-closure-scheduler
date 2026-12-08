"""
Road Closure Analytics + Low-Disruption Roadwork Scheduler
==========================================================

One script that runs the whole project:

  1. Load the Kaggle "US Road Construction and Closures (2016-2021)" CSV (in chunks)
  2. Clean it and build time / location / weather features
  3. Exploratory analysis (when and where closures happen, how long they last)
  4. Hotspot detection on a lat/lng grid
  5. Monthly forecast: SARIMA vs. seasonal-naive baseline
  6. Closure-duration model: Random Forest vs. Linear Regression vs. median baseline
  7. Roadwork scheduler: for each big city, predict the closure duration for every
     month x weekday x hour slot and export it for the web app
  8. Save charts (figures/), tables (results/) and JSON for the web app (web/data/)

Usage (from the project folder):
    python pipeline/build.py                                   # downloads the data with kagglehub
    python pipeline/build.py --input data/US_Closures.csv
    python pipeline/build.py --input data/US_Closures.csv --states FL CA TX   # faster
"""
import argparse
import json
import os
import time
import warnings
from datetime import datetime

import numpy as np
import pandas as pd

warnings.filterwarnings("ignore")

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
FIG_DIR = os.path.join(ROOT, "figures")
RES_DIR = os.path.join(ROOT, "results")
WEB_DATA = os.path.join(ROOT, "web", "data")

POI_COLS = ["Amenity", "Bump", "Crossing", "Give_Way", "Junction", "No_Exit", "Railway",
            "Roundabout", "Station", "Stop", "Traffic_Calming", "Traffic_Signal", "Turning_Loop"]
WEATHER_COLS = ["Temperature(F)", "Humidity(%)", "Visibility(mi)", "Wind_Speed(mph)", "Precipitation(in)"]
USECOLS = (["ID", "Severity", "Start_Time", "End_Time", "Start_Lat", "Start_Lng", "Distance(mi)",
            "City", "State", "Description"] + WEATHER_COLS + POI_COLS)

MODEL_FEATURES = ["Year", "Hour", "DayOfWeek", "Month", "IsWeekend", "IsRushHour", "IsNight",
                  "Start_Lat", "Start_Lng", "StateCode", "CityActivity", "POI_Count",
                  "Junction", "Traffic_Signal", "Temperature(F)", "Humidity(%)",
                  "Visibility(mi)", "Wind_Speed(mph)", "HasPrecip"]
DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]
MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]


def log(msg):
    print(f"[{datetime.now():%H:%M:%S}] {msg}", flush=True)


# --------------------------------------------------------------------------- 1. load
def load(path, states=None, chunksize=500_000):
    log(f"Loading {path} ...")
    header = pd.read_csv(path, nrows=0).columns
    cols = [c for c in USECOLS if c in header]
    missing = [c for c in ["Start_Time", "End_Time", "Start_Lat", "Start_Lng", "State"] if c not in cols]
    if missing:
        raise SystemExit(f"Input file is missing required columns: {missing}")
    parts, raw_rows, is_test = [], 0, False
    for i, chunk in enumerate(pd.read_csv(path, usecols=cols, chunksize=chunksize, low_memory=False)):
        raw_rows += len(chunk)
        if i == 0 and "Description" in chunk:
            is_test = bool(chunk["Description"].astype(str).head(1000)
                           .str.contains("synthetic test record").any())
        chunk = chunk.drop(columns=["Description"], errors="ignore")
        if states:
            chunk = chunk[chunk["State"].isin(states)]
        parts.append(clean_chunk(chunk))  # clean each chunk now to keep memory low
        log(f"  read {raw_rows:,} rows, kept {sum(len(p) for p in parts):,}")
    df = pd.concat(parts, ignore_index=True)
    n_before = len(df)
    if "ID" in df:
        df = df.drop_duplicates(subset="ID").drop(columns="ID")
    for c in ("City", "State"):
        if c in df:
            df[c] = df[c].astype("category")
    log(f"Loaded {len(df):,} clean rows from {raw_rows:,} raw rows ({n_before - len(df):,} duplicates removed)")
    return df, raw_rows, is_test


# --------------------------------------------------------------------------- 2. clean + features
def to_bool(s):
    if s.dtype == bool:
        return s.astype("int8")
    return s.astype(str).str.strip().str.lower().isin(["true", "1", "yes"]).astype("int8")


def clean_chunk(df):
    df = df.copy()
    df["Start_Time"] = pd.to_datetime(df["Start_Time"], format="mixed", errors="coerce")
    df["End_Time"] = pd.to_datetime(df["End_Time"], format="mixed", errors="coerce")
    df = df.dropna(subset=["Start_Time", "End_Time", "Start_Lat", "Start_Lng", "State"])
    df["Duration_hrs"] = (df["End_Time"] - df["Start_Time"]).dt.total_seconds() / 3600
    # keep closures between 5 minutes and 30 days (removes broken / never-closed records)
    df = df[(df["Duration_hrs"] >= 5 / 60) & (df["Duration_hrs"] <= 24 * 30)].copy()
    df = df.drop(columns=["End_Time"])
    for c in POI_COLS:
        if c in df:
            df[c] = to_bool(df[c])
    for c in WEATHER_COLS + ["Start_Lat", "Start_Lng", "Distance(mi)"]:
        if c in df:
            df[c] = pd.to_numeric(df[c], errors="coerce").astype("float32")
    return df


def add_features(df):
    st = df["Start_Time"]
    df["Year"] = st.dt.year
    df["Month"] = st.dt.month
    df["Hour"] = st.dt.hour
    df["DayOfWeek"] = st.dt.dayofweek
    df["IsWeekend"] = (df["DayOfWeek"] >= 5).astype(int)
    df["IsRushHour"] = ((df["IsWeekend"] == 0) &
                        (df["Hour"].between(7, 9) | df["Hour"].between(16, 18))).astype(int)
    df["IsNight"] = ((df["Hour"] < 6) | (df["Hour"] >= 20)).astype(int)
    for c in POI_COLS:
        if c not in df:
            df[c] = 0
    df["POI_Count"] = df[POI_COLS].sum(axis=1).astype("int8")
    for c in WEATHER_COLS:
        if c not in df:
            df[c] = np.nan
    df["HasPrecip"] = (df["Precipitation(in)"].fillna(0) > 0).astype("int8")
    city = df["City"].astype(str).replace("nan", "Unknown") if "City" in df else "Unknown"
    df["CityKey"] = (city + ", " + df["State"].astype(str)).astype("category")
    city_counts = df.groupby("CityKey", observed=True)["Hour"].transform("size").astype(float)
    df["CityActivity"] = np.log1p(city_counts)  # how busy this city is with roadwork
    df["StateCode"] = df["State"].astype("category").cat.codes
    df["Log_Duration"] = np.log1p(df["Duration_hrs"])
    return df


# --------------------------------------------------------------------------- 3. EDA
def eda(df):
    log("Exploratory analysis ...")
    by_hour = df.groupby("Hour").agg(count=("Hour", "size"), median_hrs=("Duration_hrs", "median"))
    by_dow = df.groupby("DayOfWeek").agg(count=("Hour", "size"), median_hrs=("Duration_hrs", "median"))
    by_month = df.groupby("Month").agg(count=("Hour", "size"), median_hrs=("Duration_hrs", "median"))
    by_year = df.groupby("Year").agg(count=("Hour", "size"), median_hrs=("Duration_hrs", "median"))
    top_states = df["State"].value_counts().head(15)
    top_cities = df["CityKey"].value_counts().head(15)
    rush = df.groupby(["IsRushHour", "IsWeekend"])["Duration_hrs"].median()
    poi = df.groupby(df["POI_Count"].clip(upper=3))["Duration_hrs"].median()
    for name, t in {"eda_by_hour": by_hour, "eda_by_weekday": by_dow, "eda_by_month": by_month,
                    "eda_by_year": by_year, "eda_top_states": top_states.rename("count"),
                    "eda_top_cities": top_cities.rename("count")}.items():
        t.to_csv(os.path.join(RES_DIR, f"{name}.csv"))
    return {
        "by_hour": {"labels": [f"{h:02d}:00" for h in by_hour.index], "count": by_hour["count"].tolist(),
                    "median_hrs": by_hour["median_hrs"].round(2).tolist()},
        "by_weekday": {"labels": [DAYS[i] for i in by_dow.index], "count": by_dow["count"].tolist(),
                       "median_hrs": by_dow["median_hrs"].round(2).tolist()},
        "by_month": {"labels": [MONTHS[i - 1] for i in by_month.index], "count": by_month["count"].tolist(),
                     "median_hrs": by_month["median_hrs"].round(2).tolist()},
        "by_year": {"labels": [str(y) for y in by_year.index], "count": by_year["count"].tolist(),
                    "median_hrs": by_year["median_hrs"].round(2).tolist()},
        "top_states": {"labels": top_states.index.tolist(), "count": top_states.tolist()},
        "top_cities": {"labels": top_cities.index.tolist(), "count": top_cities.tolist()},
        "median_hrs_rush_weekday": round(float(rush.get((1, 0), np.nan)), 2),
        "median_hrs_other_weekday": round(float(rush.get((0, 0), np.nan)), 2),
        "median_hrs_weekend": round(float(df.loc[df["IsWeekend"] == 1, "Duration_hrs"].median()), 2),
        "median_hrs_by_poi": {str(k): round(float(v), 2) for k, v in poi.items()},
    }


# --------------------------------------------------------------------------- 4. hotspots
def hotspots(df, cell=0.25, top=400):
    log("Hotspot detection ...")
    g = df.assign(LatBin=(df["Start_Lat"] / cell).round() * cell,
                  LngBin=(df["Start_Lng"] / cell).round() * cell)
    cells = g.groupby(["LatBin", "LngBin"]).agg(
        count=("Hour", "size"), median_hrs=("Duration_hrs", "median"),
        city=("CityKey", lambda s: s.value_counts().index[0])).reset_index()
    # z-score of the (log) count: a cell is a hotspot if it is far above the typical cell
    lc = np.log1p(cells["count"])
    cells["z"] = (lc - lc.mean()) / (lc.std() or 1)
    cells["hotspot"] = cells["z"] >= 1.96
    cells = cells.sort_values("count", ascending=False)
    cells.to_csv(os.path.join(RES_DIR, "hotspot_cells.csv"), index=False)
    out = cells.head(top)
    return {
        "cell_deg": cell,
        "n_cells": int(len(cells)),
        "n_hotspots": int(cells["hotspot"].sum()),
        "cells": [{"lat": round(r.LatBin, 3), "lng": round(r.LngBin, 3), "count": int(r.count),
                   "median_hrs": round(float(r.median_hrs), 2), "city": r.city, "hot": bool(r.hotspot)}
                  for r in out.itertuples()],
    }


# --------------------------------------------------------------------------- 5. forecast
def mape(y, p):
    y, p = np.asarray(y, float), np.asarray(p, float)
    m = y > 0
    return float(np.mean(np.abs((y[m] - p[m]) / y[m])) * 100)


def forecast(df, horizon=12):
    log("Monthly forecast ...")
    s = df.set_index("Start_Time").resample("MS").size().astype(float)
    s = s[s.index >= s.index.min()]
    train, test = s.iloc[:-horizon], s.iloc[-horizon:]
    naive = train.iloc[-12:].values  # same month last year
    res = {"labels": [d.strftime("%Y-%m") for d in s.index], "actual": s.round().astype(int).tolist(),
           "test_start": test.index[0].strftime("%Y-%m"), "models": {}}
    res["models"]["Seasonal naive"] = {"test_pred": naive.round().tolist(), "mape": round(mape(test, naive), 1)}
    try:
        from statsmodels.tsa.statespace.sarimax import SARIMAX
        fit = SARIMAX(train, order=(1, 1, 1), seasonal_order=(1, 1, 1, 12),
                      enforce_stationarity=False, enforce_invertibility=False).fit(disp=False)
        pred = fit.forecast(horizon).clip(lower=0)
        res["models"]["SARIMA(1,1,1)(1,1,1,12)"] = {"test_pred": pred.round().tolist(),
                                                    "mape": round(mape(test, pred), 1)}
        full = SARIMAX(s, order=(1, 1, 1), seasonal_order=(1, 1, 1, 12),
                       enforce_stationarity=False, enforce_invertibility=False).fit(disp=False)
        fut = full.get_forecast(horizon)
        mean, ci = fut.predicted_mean.clip(lower=0), fut.conf_int().clip(lower=0)
        res["future"] = {"labels": [d.strftime("%Y-%m") for d in mean.index], "pred": mean.round().tolist(),
                         "lo": ci.iloc[:, 0].round().tolist(), "hi": ci.iloc[:, 1].round().tolist()}
        res["best"] = min(res["models"], key=lambda k: res["models"][k]["mape"])
    except ImportError:
        log("  statsmodels not installed -> SARIMA skipped (pip install statsmodels)")
        res["best"] = "Seasonal naive"
        res["future"] = {"labels": [(s.index[-1] + pd.DateOffset(months=i + 1)).strftime("%Y-%m")
                                    for i in range(horizon)], "pred": s.iloc[-12:].round().tolist(),
                         "lo": None, "hi": None}
    pd.DataFrame({k: [v["mape"]] for k, v in res["models"].items()}).T.rename(
        columns={0: "MAPE_%"}).to_csv(os.path.join(RES_DIR, "forecast_mape.csv"))
    s.to_csv(os.path.join(RES_DIR, "monthly_counts.csv"), header=["count"])
    return res


# --------------------------------------------------------------------------- 6. duration model
def train_model(df, max_rows, n_trees, seed=42):
    from sklearn.ensemble import RandomForestRegressor
    from sklearn.linear_model import LinearRegression
    from sklearn.metrics import mean_absolute_error, r2_score

    log("Training closure-duration models ...")
    data = df[MODEL_FEATURES + ["Log_Duration", "Duration_hrs"]].copy()
    medians = data[MODEL_FEATURES].median(numeric_only=True)
    data[MODEL_FEATURES] = data[MODEL_FEATURES].fillna(medians)
    # Random 80/20 split with Year as a feature. A strict "train on old years, test on 2021" split
    # does not work on this dataset: the data sources grew ~20x from 2016 to 2021, so closure
    # durations in 2021 follow a different distribution than earlier years (distribution shift).
    te = data.sample(frac=0.2, random_state=seed)
    tr = data.drop(te.index)
    split = "random 80/20 (Year used as a feature)"
    if len(tr) > max_rows:
        tr = tr.sample(max_rows, random_state=seed)
    if len(te) > max_rows // 4:
        te = te.sample(max_rows // 4, random_state=seed)
    Xtr, ytr, Xte, yte = tr[MODEL_FEATURES], tr["Log_Duration"], te[MODEL_FEATURES], te["Log_Duration"]

    results = {}

    def score(name, pred_log, t0):
        results[name] = {
            "r2_log": round(float(r2_score(yte, pred_log)), 3),
            "mae_hrs": round(float(mean_absolute_error(np.expm1(yte), np.expm1(pred_log))), 2),
            "median_ae_hrs": round(float(np.median(np.abs(np.expm1(yte) - np.expm1(pred_log)))), 2),
            "train_sec": round(time.time() - t0, 1),
        }
        log(f"  {name}: {results[name]}")

    t0 = time.time()
    score("Median baseline", np.full(len(yte), ytr.median()), t0)
    t0 = time.time()
    lr = LinearRegression().fit(Xtr, ytr)
    score("Linear Regression", lr.predict(Xte), t0)
    t0 = time.time()
    rf = RandomForestRegressor(n_estimators=n_trees, max_depth=18, min_samples_leaf=20,
                               max_features=0.5, n_jobs=-1, random_state=seed).fit(Xtr, ytr)
    score("Random Forest", rf.predict(Xte), t0)

    imp = pd.Series(rf.feature_importances_, index=MODEL_FEATURES).sort_values(ascending=False)
    imp.to_csv(os.path.join(RES_DIR, "feature_importance.csv"), header=["importance"])
    pd.DataFrame(results).T.to_csv(os.path.join(RES_DIR, "duration_model_comparison.csv"))
    info = {"split": split, "n_train": int(len(tr)), "n_test": int(len(te)), "results": results,
            "best": "Random Forest", "features": MODEL_FEATURES,
            "importance": {"labels": imp.index.tolist(), "values": imp.round(4).tolist()}}
    return rf, medians, info


# --------------------------------------------------------------------------- 7. scheduler
def scheduler(df, rf, medians, n_cities=30, min_events=300):
    """For each big city, predict closure duration for every month x weekday x hour."""
    log("Building roadwork scheduler tables ...")
    counts = df["CityKey"].value_counts()
    cities = [c for c in counts.index if counts[c] >= min_events and not c.startswith("Unknown")][:n_cities]
    grid = pd.DataFrame([(m, d, h) for m in range(1, 13) for d in range(7) for h in range(24)],
                        columns=["Month", "DayOfWeek", "Hour"])
    grid["IsWeekend"] = (grid["DayOfWeek"] >= 5).astype(int)
    grid["IsRushHour"] = ((grid["IsWeekend"] == 0) &
                          (grid["Hour"].between(7, 9) | grid["Hour"].between(16, 18))).astype(int)
    grid["IsNight"] = ((grid["Hour"] < 6) | (grid["Hour"] >= 20)).astype(int)
    grid["Year"] = int(df["Year"].max())  # predict for the most recent year's conditions
    out = []
    for ck in cities:
        c = df[df["CityKey"] == ck]
        g = grid.copy()
        g["Start_Lat"], g["Start_Lng"] = c["Start_Lat"].median(), c["Start_Lng"].median()
        g["StateCode"] = int(c["StateCode"].mode()[0])
        g["CityActivity"] = float(c["CityActivity"].iloc[0])
        g["POI_Count"] = float(c["POI_Count"].median())
        g["Junction"] = int(c["Junction"].mean() >= 0.5)
        g["Traffic_Signal"] = int(c["Traffic_Signal"].mean() >= 0.5)
        wx = c.groupby("Month")[["Temperature(F)", "Humidity(%)", "Visibility(mi)", "Wind_Speed(mph)"]].median()
        for col in wx.columns:
            g[col] = g["Month"].map(wx[col]).fillna(c[col].median()).fillna(medians[col])
        g["HasPrecip"] = 0  # roadwork is planned for dry days
        pred_hrs = np.expm1(rf.predict(g[MODEL_FEATURES].fillna(medians)))
        pred = (pred_hrs * 60).round().astype(int).reshape(12, 168)  # minutes, [month][dow*24+hour]
        act = c.groupby(["DayOfWeek", "Hour"]).size().reindex(
            pd.MultiIndex.from_product([range(7), range(24)]), fill_value=0).values.astype(float)
        act = np.round(100 * act / (act.max() or 1)).astype(int)
        out.append({"key": ck, "n": int(len(c)), "lat": round(float(c["Start_Lat"].median()), 4),
                    "lng": round(float(c["Start_Lng"].median()), 4),
                    "median_hrs": round(float(c["Duration_hrs"].median()), 2),
                    "pred_min": pred.tolist(), "activity": act.tolist()})
    log(f"  {len(out)} cities")
    return {"cities": out}


# --------------------------------------------------------------------------- 8. figures
def figures(summary, fc):
    import matplotlib
    matplotlib.use("Agg")
    import matplotlib.pyplot as plt

    log("Saving figures ...")
    plt.rcParams.update({"figure.dpi": 120, "axes.spines.top": False, "axes.spines.right": False})
    e = summary["eda"]

    def bar(key, title, fname, field="count", ylabel="Closures"):
        fig, ax = plt.subplots(figsize=(8, 3.6))
        ax.bar(e[key]["labels"], e[key][field], color="#2f6fb3")
        ax.set_title(title)
        ax.set_ylabel(ylabel)
        plt.xticks(rotation=45 if len(e[key]["labels"]) > 12 else 0, ha="right")
        fig.tight_layout()
        fig.savefig(os.path.join(FIG_DIR, fname))
        plt.close(fig)

    bar("by_hour", "Closures by start hour", "01_by_hour.png")
    bar("by_weekday", "Closures by weekday", "02_by_weekday.png")
    bar("by_month", "Closures by month", "03_by_month.png")
    bar("by_year", "Closures by year", "04_by_year.png")
    bar("by_hour", "Median closure duration by start hour", "05_duration_by_hour.png",
        field="median_hrs", ylabel="Hours")
    bar("top_states", "Top states", "06_top_states.png")

    fig, ax = plt.subplots(figsize=(9, 3.8))
    ax.plot(fc["labels"], fc["actual"], label="Actual", color="#333")
    i0 = fc["labels"].index(fc["test_start"])
    for name, m in fc["models"].items():
        ax.plot(fc["labels"][i0:], m["test_pred"], "--", label=f"{name} (MAPE {m['mape']}%)")
    if fc.get("future"):
        ax.plot(fc["future"]["labels"], fc["future"]["pred"], color="#d9822b", label="Next 12 months")
    ticks = list(range(0, len(fc["labels"]) + len(fc["future"]["labels"]), 6))
    ax.set_xticks(ticks)
    ax.tick_params(axis="x", rotation=45)
    ax.set_title("Monthly closures: actual vs forecast")
    ax.legend(fontsize=8)
    fig.tight_layout()
    fig.savefig(os.path.join(FIG_DIR, "07_forecast.png"))
    plt.close(fig)

    imp = summary["model"]["importance"]
    fig, ax = plt.subplots(figsize=(7, 4.5))
    ax.barh(imp["labels"][::-1], imp["values"][::-1], color="#2f6fb3")
    ax.set_title("Random Forest feature importance (closure duration)")
    fig.tight_layout()
    fig.savefig(os.path.join(FIG_DIR, "08_feature_importance.png"))
    plt.close(fig)


# --------------------------------------------------------------------------- download
def download_from_kaggle():
    """Download the dataset with kagglehub (cached after the first time) and return the CSV path."""
    try:
        import kagglehub
    except ImportError:
        raise SystemExit("kagglehub is not installed: pip install kagglehub  (or pass --input path/to/file.csv)")
    log("Downloading dataset from Kaggle with kagglehub (first time only, it is a few GB) ...")
    folder = kagglehub.dataset_download("sobhanmoosavi/us-road-construction-and-closures")
    csvs = [os.path.join(r, f) for r, _, fs in os.walk(folder) for f in fs if f.lower().endswith(".csv")]
    if not csvs:
        raise SystemExit(f"No CSV found in {folder}")
    path = max(csvs, key=os.path.getsize)
    log(f"Using {path}")
    return path


# --------------------------------------------------------------------------- main
def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--input", help="path to the Kaggle CSV (leave out to download it with kagglehub)")
    ap.add_argument("--states", nargs="*", help="only these states, e.g. FL CA TX (faster)")
    ap.add_argument("--max-train-rows", type=int, default=400_000)
    ap.add_argument("--trees", type=int, default=150)
    ap.add_argument("--cities", type=int, default=30)
    a = ap.parse_args()

    for d in (FIG_DIR, RES_DIR, WEB_DATA):
        os.makedirs(d, exist_ok=True)
    if not a.input:
        a.input = download_from_kaggle()
    t_start = time.time()
    df, raw_rows, is_test = load(a.input, a.states)
    df = add_features(df)

    summary = {
        "generated": datetime.now().strftime("%Y-%m-%d %H:%M"),
        "data_source": "TEST (fake data)" if is_test else "Kaggle: US Road Construction and Closures 2016-2021",
        "is_test_data": is_test,
        "states_filter": a.states or "all",
        "overview": {
            "raw_rows": int(raw_rows), "clean_rows": int(len(df)),
            "states": int(df["State"].nunique()), "cities": int(df["CityKey"].nunique()),
            "date_from": df["Start_Time"].min().strftime("%Y-%m-%d"),
            "date_to": df["Start_Time"].max().strftime("%Y-%m-%d"),
            "median_duration_hrs": round(float(df["Duration_hrs"].median()), 2),
        },
    }
    summary["eda"] = eda(df)
    hs = hotspots(df)
    summary["hotspots"] = {"n_cells": hs["n_cells"], "n_hotspots": hs["n_hotspots"], "cell_deg": hs["cell_deg"]}
    summary["forecast"] = forecast(df)
    rf, medians, summary["model"] = train_model(df, a.max_train_rows, a.trees)
    sched = scheduler(df, rf, medians, n_cities=a.cities)
    figures(summary, summary["forecast"])

    def tidy(o):  # make everything valid JSON (NaN -> null, numpy -> python)
        if isinstance(o, dict):
            return {str(k): tidy(v) for k, v in o.items()}
        if isinstance(o, (list, tuple)):
            return [tidy(v) for v in o]
        if isinstance(o, (np.integer,)):
            return int(o)
        if isinstance(o, (float, np.floating)):
            return None if not np.isfinite(o) else float(o)
        if isinstance(o, np.bool_):
            return bool(o)
        return o

    def dump(obj, name):
        with open(os.path.join(WEB_DATA, name), "w") as f:
            json.dump(tidy(obj), f, separators=(",", ":"), allow_nan=False)

    dump(summary, "summary.json")
    dump(hs, "hotspots.json")
    dump(sched, "scheduler.json")
    log(f"Done in {time.time() - t_start:.0f}s. Web data written to web/data/, charts to figures/, tables to results/")
    if is_test:
        log("WARNING: this run used FAKE test data. Re-run on the real Kaggle CSV before your demo.")


if __name__ == "__main__":
    main()
