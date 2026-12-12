# Atlas AI training data

Separate, ready-to-use training data from Atlas AI, so anyone looking
for AI training data can grab it directly.

## Files
- `atlas-training-data.jsonl` — 3467 Q&A pairs, one JSON object per line:
  `{"question": ..., "answer": ..., "category": ..., "source": ..., "license": ...}`
  - Knowledge pairs derived from Atlas's built-in knowledge base (`kb.json`, 1179 topics + properties).
  - Benchmark pairs from Atlas's test benchmark (answer = expected-answer substring used for scoring, not a full polished reply — labeled in `source`).
- `unknowns-example.jsonl` — format example for unknown-question exports
  (questions Atlas couldn't answer; these become new training data in the next update).

## License
MIT, same as the Atlas repo. Use it, fork it, train on it — keep the credit.

## Honest notes
- This is curated Q&A / knowledge data, not scraped web text and not
  anyone's private chats. User chats/exports are never included.
- Answers are short factual statements; benchmark answers may be single
  words/numbers (scoring substrings).
- Dictionary definitions in Atlas come from Princeton WordNet (see repo
  README attribution) and are not duplicated here.

## Imported open datasets (`imported/`)
27,197 curated Q&A rows from Dolly 15k, OpenAssistant oasst1/oasst2,
CommonsenseQA, GSM8K, and SmolTalk (Apache sub-set) — sharded jsonl,
licenses/attribution/full-dataset links in `SOURCES.md`, counts and
hashes in `manifest.json`, gzip helper in `decompress.py`.
