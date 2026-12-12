# Imported training data — sources, licenses, architecture

Curated subsets imported 2026-12-12 for Atlas. Text-only extraction
(no PDF/binary content), cleaned, deduped, profanity/adult-filtered
(Atlas is family-friendly), stored as jsonl shards in `imported/`
(see `manifest.json` for row counts + SHA-256 hashes). Gzip mirrors
(`*.jsonl.gz`, ~30% of text size) are produced by `decompress.py`
workflow / release uploads; decompress with `python3 decompress.py`.

Each row: `{"question", "answer", "category", "source", "license"}`.

| Dataset | License (verified at source) | Full size | Kept here | Full dataset |
|---|---|---|---|---|
| Databricks Dolly 15k | CC BY-SA 3.0 | 15,011 pairs, 13 MB jsonl | 5,923 | https://huggingface.co/datasets/databricks/databricks-dolly-15k |
| OpenAssistant oasst1 | Apache 2.0 | 88,838 messages | 2,481 pairs | https://huggingface.co/datasets/OpenAssistant/oasst1 |
| OpenAssistant oasst2 | Apache 2.0 | ~135k messages | 2,503 pairs | https://huggingface.co/datasets/OpenAssistant/oasst2 |
| CommonsenseQA | MIT | 9,741 train questions | 9,613 | https://huggingface.co/datasets/tau/commonsense_qa |
| GSM8K | MIT | 7,473 train problems | 5,201 | https://huggingface.co/datasets/openai/gsm8k · https://github.com/openai/grade-school-math |
| SmolTalk (smol-magpie-ultra subset only) | Apache 2.0 (new SmolTalk sub-sets; other sub-sets keep original licenses and were NOT imported) | 400k in subset, 1.1M total | 1,476 | https://huggingface.co/datasets/HuggingFaceTB/smoltalk |

Skipped on purpose: Alpaca and similar non-commercial (CC BY-NC) data.

Notes:
- Dolly rows needing a context passage were dropped (pure Q&A only).
  CC BY-SA: share-alike + attribution applies to Dolly-derived rows.
- OpenAssistant pairs are English prompter→assistant from the "ready" split.
- CommonsenseQA answers are the correct choice text; choices are in the question.
- GSM8K calculator annotations (`<<...>>`) stripped; final answer kept.
- SmolTalk rows are first user/assistant turn only.

## Size limits (why shards, not dumps)
GitHub: 100 MB max per file, repos should stay under ~1–5 GB,
GitHub Pages sites ~1 GB. So: curated subsets here, full datasets
linked above, shards ~1.4 MB text (~0.4 MB gz) each.

## Future architecture: two repos / two sites (documented, not created)
- `atlas-ai-1-1` (this repo): main site + app + training data.
- Optional future `atlas-brain` repo + GitHub Pages site: serves KB /
  training shards as static files; main site lazy-loads shards it needs
  (GitHub Pages sends CORS `Access-Control-Allow-Origin: *`, so
  cross-site fetch works). Splits brain size from app size; each repo
  stays small; brain updates don't redeploy the app.
- Needs Charlie's confirm before creating the second repo.
