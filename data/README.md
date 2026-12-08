# Data

Download **US Road Construction and Closures (2016–2021)** from Kaggle:
https://www.kaggle.com/datasets/sobhanmoosavi/us-road-construction-and-closures

Unzip it and put the CSV file in this folder. The file is several GB, so it is excluded by `.gitignore`
and is never uploaded to GitHub.

Then run, from the project folder:

```bash
python pipeline/build.py --input data/<name-of-the-csv>.csv
```
