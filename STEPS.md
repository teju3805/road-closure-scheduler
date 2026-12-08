# What to do, step by step

## 1. Set up (10 min)
1. Unzip this folder somewhere, e.g. `Documents/road-closure-scheduler`.
2. Open a terminal in that folder and install the libraries:
   ```bash
   pip install -r requirements.txt
   ```

## 2 + 3. Get the data and run the analysis (one command)
```bash
python pipeline/build.py
```
This downloads the dataset with **kagglehub** the first time (a few GB, cached afterwards), then runs everything.
- If your laptop has 8 GB RAM or less, or it's very slow, use a few states:
  `python pipeline/build.py --states FL CA TX AZ`
- If kagglehub asks for credentials: run `python -c "import kagglehub; kagglehub.login()"` once.
- Already downloaded the CSV by hand? Use `python pipeline/build.py --input data/<file>.csv`
- When it finishes it prints the results and writes:
  `web/data/*.json` (website data), `figures/*.png` (charts for your report), `results/*.csv` (tables).
- Check that the yellow "FAKE test data" banner is gone from the website (step 4). If it's still there,
  the pipeline didn't run on the real file.

## 4. Look at the website on your laptop
```bash
cd web
python -m http.server 8000
```
Open http://localhost:8000. Don't double-click index.html; it must be opened through this server.

## 5. Put it on GitHub (account: teju3805)
1. On github.com click **New repository**, name it `road-closure-scheduler`, keep it **Public**,
   and do NOT tick "Add a README" (you already have one).
2. In the project folder:
   ```bash
   git init
   git add .
   git commit -m "Road closure analytics pipeline and roadwork scheduler web app"
   git branch -M main
   git remote add origin https://github.com/teju3805/road-closure-scheduler.git
   git push -u origin main
   ```
3. Check on GitHub that `data/` does **not** contain the big CSV (the .gitignore keeps it out) and that
   `web/data/` **does** contain the three JSON files (the website needs them).

## 6. Deploy on Vercel (5 min)
1. Go to https://vercel.com and sign up with **Continue with GitHub**.
2. **Add New → Project →** import `road-closure-scheduler`.
3. Set **Root Directory** to `web`. Framework Preset: **Other**. Leave Build Command empty.
4. Click **Deploy**. You get a link like `https://road-closure-scheduler.vercel.app`.
5. Paste the link at the top of README.md, commit and push again. Every push redeploys automatically.

## 7. Before the demo
- Fill in the Results table in README.md with your real numbers (printed by the pipeline).
- Take a screenshot of the scheduler, save it as `figures/screenshot_scheduler.png`, uncomment the image line in README.
- Practise the demo: pick a big city → choose a month → show best/worst slots → move the traffic slider to 0
  and show how the recommendation changes → hover the heatmap to explain one cell.
