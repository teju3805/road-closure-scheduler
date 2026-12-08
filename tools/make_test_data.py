"""
Generate a SMALL FAKE dataset with the same columns as the real Kaggle file
(US Road Construction and Closures 2016-2021), only for testing that the
pipeline and web app run end-to-end.

DO NOT use the output of this script for your final results.
Run the pipeline on the real Kaggle CSV before your demo.

Usage:
    python tools/make_test_data.py --rows 120000 --out data/test_closures.csv
"""
import argparse

import numpy as np
import pandas as pd

COLUMNS = [
    "ID", "Severity", "Start_Time", "End_Time", "Start_Lat", "Start_Lng", "End_Lat", "End_Lng",
    "Distance(mi)", "Description", "Number", "Street", "Side", "City", "County", "State", "Zipcode",
    "Country", "Timezone", "Airport_Code", "Weather_Timestamp", "Temperature(F)", "Wind_Chill(F)",
    "Humidity(%)", "Pressure(in)", "Visibility(mi)", "Wind_Direction", "Wind_Speed(mph)",
    "Precipitation(in)", "Weather_Condition", "Amenity", "Bump", "Crossing", "Give_Way", "Junction",
    "No_Exit", "Railway", "Roundabout", "Station", "Stop", "Traffic_Calming", "Traffic_Signal",
    "Turning_Loop", "Sunrise_Sunset", "Civil_Twilight", "Nautical_Twilight", "Astronomical_Twilight",
]

# (city, state, lat, lng, weight, urban)
CITIES = [
    ("Miami", "FL", 25.76, -80.19, 9, 1), ("Orlando", "FL", 28.54, -81.38, 7, 1),
    ("Tampa", "FL", 27.95, -82.46, 6, 1), ("Jacksonville", "FL", 30.33, -81.66, 5, 1),
    ("Gainesville", "FL", 29.65, -82.32, 2, 0), ("Los Angeles", "CA", 34.05, -118.24, 10, 1),
    ("San Diego", "CA", 32.72, -117.16, 5, 1), ("Sacramento", "CA", 38.58, -121.49, 4, 1),
    ("Fresno", "CA", 36.74, -119.79, 2, 0), ("Houston", "TX", 29.76, -95.37, 8, 1),
    ("Dallas", "TX", 32.78, -96.80, 7, 1), ("Austin", "TX", 30.27, -97.74, 5, 1),
    ("Amarillo", "TX", 35.22, -101.83, 1, 0), ("Phoenix", "AZ", 33.45, -112.07, 7, 1),
    ("Tucson", "AZ", 32.22, -110.97, 3, 1), ("Flagstaff", "AZ", 35.20, -111.65, 1, 0),
]


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--rows", type=int, default=120000)
    ap.add_argument("--out", default="data/test_closures.csv")
    ap.add_argument("--seed", type=int, default=7)
    a = ap.parse_args()
    rng = np.random.default_rng(a.seed)
    n = a.rows

    w = np.array([c[4] for c in CITIES], float)
    ci = rng.choice(len(CITIES), size=n, p=w / w.sum())
    city = np.array([c[0] for c in CITIES])[ci]
    state = np.array([c[1] for c in CITIES])[ci]
    lat = np.array([c[2] for c in CITIES])[ci] + rng.normal(0, 0.12, n)
    lng = np.array([c[3] for c in CITIES])[ci] + rng.normal(0, 0.12, n)
    urban = np.array([c[5] for c in CITIES])[ci]

    # time: growth over years, summer peak, covid dip, weekday + daytime start bias
    days = pd.date_range("2016-02-04", "2021-12-31", freq="D")
    doy = days.dayofyear.values
    t = np.arange(len(days)) / len(days)
    wday = np.where(days.dayofweek.values < 5, 1.0, 0.45)
    covid = np.where((days >= "2020-03-15") & (days <= "2020-06-30"), 0.55, 1.0)
    dw = (0.6 + 0.8 * t) * (1 + 0.35 * np.sin(2 * np.pi * (doy - 100) / 365)) * wday * covid
    d = rng.choice(len(days), size=n, p=dw / dw.sum())
    hour_p = np.array([2, 1, 1, 1, 2, 4, 7, 9, 10, 10, 9, 8, 7, 7, 6, 6, 5, 4, 3, 3, 4, 5, 4, 3], float)
    hr = rng.choice(24, size=n, p=hour_p / hour_p.sum())
    start = days[d] + pd.to_timedelta(hr, unit="h") + pd.to_timedelta(rng.integers(0, 3600, n), unit="s")

    junction = rng.random(n) < 0.12 + 0.08 * urban
    signal = rng.random(n) < 0.10 + 0.15 * urban
    temp = 75 + 15 * np.sin(2 * np.pi * (doy[d] - 110) / 365) + rng.normal(0, 8, n) - 8 * (state == "CA")
    precip = rng.random(n) < 0.08
    vis = np.where(precip, rng.uniform(1, 7, n), rng.uniform(8, 10, n))

    rush = ((hr >= 7) & (hr <= 9)) | ((hr >= 16) & (hr <= 18))
    weekday = days[d].dayofweek.values < 5
    base = 6.0 * (1 + 0.9 * (rush & weekday) * urban) * (1 + 0.3 * junction) * (1 + 0.25 * precip)
    base *= np.where(state == "AZ", 1.6, 1.0) * (1 + 0.3 * (hr >= 20) * -1)
    dur_h = np.clip(rng.lognormal(np.log(base), 1.1), 0.1, 24 * 40)
    end = start + pd.to_timedelta(dur_h * 3600, unit="s")

    df = pd.DataFrame({c: np.nan for c in COLUMNS}, index=range(n))
    df["ID"] = [f"C-{i}" for i in range(n)]
    df["Severity"] = rng.choice([1, 2, 3, 4], size=n, p=[0.05, 0.6, 0.3, 0.05])
    df["Start_Time"] = start.strftime("%Y-%m-%d %H:%M:%S")
    df["End_Time"] = pd.DatetimeIndex(end).strftime("%Y-%m-%d %H:%M:%S")
    df["Start_Lat"], df["Start_Lng"] = lat, lng
    df["End_Lat"], df["End_Lng"] = lat + rng.normal(0, 0.005, n), lng + rng.normal(0, 0.005, n)
    df["Distance(mi)"] = np.round(rng.exponential(1.2, n), 3)
    df["Description"] = "Road construction (synthetic test record)"
    df["City"], df["State"], df["Country"] = city, state, "US"
    df["Temperature(F)"] = np.round(temp, 1)
    df["Humidity(%)"] = np.round(rng.uniform(30, 95, n))
    df["Visibility(mi)"] = np.round(vis, 1)
    df["Wind_Speed(mph)"] = np.round(rng.exponential(7, n), 1)
    df["Precipitation(in)"] = np.where(precip, np.round(rng.exponential(0.1, n), 2), 0.0)
    df["Weather_Condition"] = np.where(precip, "Rain", "Fair")
    for c in ["Amenity", "Bump", "Crossing", "Give_Way", "No_Exit", "Railway", "Roundabout",
              "Station", "Stop", "Traffic_Calming", "Turning_Loop"]:
        df[c] = rng.random(n) < 0.03
    df["Junction"], df["Traffic_Signal"] = junction, signal
    df["Sunrise_Sunset"] = np.where((hr >= 6) & (hr < 19), "Day", "Night")
    # a few dirty rows, like real data
    bad = rng.choice(n, size=n // 200, replace=False)
    df.loc[bad[: len(bad) // 2], "End_Time"] = np.nan
    df.loc[bad[len(bad) // 2:], "Start_Lat"] = np.nan

    import os
    os.makedirs(os.path.dirname(a.out) or ".", exist_ok=True)
    df.to_csv(a.out, index=False)
    print(f"Wrote {n:,} FAKE test rows to {a.out}")


if __name__ == "__main__":
    main()
