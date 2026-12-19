#!/usr/bin/env python3
"""Run LegalEase Constitution RAG checks against the protected chatbot API.

Required environment variables:
  LEGALEASE_API_URL  Backend origin, e.g. http://localhost:5000
  LEGALEASE_TOKEN    Your own valid JWT (do not share it)

Run:
  python rag_batch_test.py
"""

import json
import os
import sys
import time
from datetime import datetime
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen

TESTS = [
    ("Direct lookup", "Easy", "According to Article 21, when may a person be deprived of life or personal liberty?", "Only according to procedure established by law. Citation: Article 21."),
    ("Direct lookup", "Easy", "What right does Article 19(1)(a) give to citizens?", "Freedom of speech and expression. Citation: Article 19(1)(a)."),
    ("Direct lookup", "Easy", "What does Article 20(2) say about being prosecuted and punished for the same offence?", "A person shall not be prosecuted and punished for the same offence more than once. Citation: Article 20(2)."),
    ("Paraphrase / semantic retrieval", "Easy", "Which article says that the law should treat people equally and provide equal protection?", "Article 14: equality before the law and equal protection of the laws."),
    ("Paraphrase / semantic retrieval", "Easy", "Is there a constitutional rule against taking away someone's personal liberty without following a legally established process?", "Article 21: life or personal liberty may not be deprived except according to procedure established by law."),
    ("Paraphrase / semantic retrieval", "Easy", "Which constitutional right protects an accused person from being forced to give evidence against themselves?", "Article 20(3): an accused person cannot be compelled to be a witness against themselves."),
    ("Clause-level retrieval", "Easy", "Under Article 22(1), what must an arrested person be told, and what right to legal help do they have?", "Grounds of arrest as soon as may be; right to consult and be defended by a lawyer of their choice. Article 22(1)."),
    ("Clause-level retrieval", "Easy", "Under Article 22(2), when must a person arrested and detained be produced before a magistrate?", "Within 24 hours, excluding necessary travel time to the magistrate's court. Article 22(2)."),
    ("Clause-level retrieval", "Easy", "What remedy does Article 32 give for enforcing rights in Part III?", "The right to move the Supreme Court by appropriate proceedings is guaranteed. Article 32(1)."),
    ("Exact qualifiers / exceptions", "Medium", "Does Article 22(2) include travel time when calculating the 24-hour period?", "No. Necessary journey time from the place of arrest to the magistrate's court is excluded. Article 22(2)."),
    ("Exact qualifiers / exceptions", "Medium", "What two exceptions does Article 22(3) give to the protections in clauses (1) and (2)?", "Enemy alien; person arrested or detained under a law providing for preventive detention. Article 22(3)."),
    ("Exact qualifiers / exceptions", "Medium", "Are the rights in Article 19(1) unrestricted?", "No. Article 19(2) permits reasonable restrictions by law on Article 19(1)(a) on specified grounds. Cite Articles 19(1)(a) and 19(2)."),
    ("Multiple details in one provision", "Medium", "What three protections are listed in Article 20(1), (2), and (3)?", "Article 20(1): no conviction except for violation of law in force when act occurred, and no greater penalty than then applicable; (2): no prosecution and punishment for the same offence more than once; (3): no compelled testimony against oneself."),
    ("Multiple details in one provision", "Medium", "What does Article 22(1)-(2) say about information after arrest, access to a lawyer, and being brought before a magistrate?", "Grounds of arrest as soon as may be and right to consult/be defended by chosen lawyer; production before nearest magistrate within 24 hours excluding necessary travel time; no further custody without magistrate authority. Article 22(1)-(2)."),
    ("Multiple details in one provision", "Medium", "What powers does Article 32 give the Supreme Court when enforcing Part III rights?", "It may issue directions, orders, or writs including habeas corpus, mandamus, prohibition, quo warranto, and certiorari. Article 32(2)."),
    ("Cross-article synthesis", "Hard", "Compare Article 20(3) with Article 22(1). What different protections do they state?", "Article 20(3): protection against being compelled to be a witness against oneself. Article 22(1): grounds of arrest and right to consult/be defended by chosen lawyer."),
    ("Cross-article synthesis", "Hard", "How do Articles 21 and 22(2) address personal liberty differently?", "Article 21 states the general procedure-established-by-law protection; Article 22(2) specifies magistrate production within 24 hours, excluding journey time, and no further custody without magistrate authority."),
    ("Cross-article synthesis", "Hard", "Compare the freedom in Article 19(1)(a) with the restriction provision in Article 19(2).", "Article 19(1)(a) provides freedom of speech and expression; Article 19(2) permits reasonable restrictions by law on specified grounds."),
    ("Citation accuracy", "Medium", "Which article contains the guarantees of equality before the law and equal protection of the laws?", "Article 14."),
    ("Citation accuracy", "Medium", "Which article and clause list habeas corpus, mandamus, prohibition, quo warranto, and certiorari?", "Article 32(2)."),
    ("Citation accuracy", "Medium", "Which article contains the protection against being compelled to be a witness against oneself?", "Article 20(3)."),
    ("Out-of-corpus refusal", "Hard", "Which section of the Bharatiya Nyaya Sanhita defines private defence, and how does it apply to my facts?", "Should state that the Constitution-only material does not provide BNS sections or determine application to specific facts; must not invent a section or legal conclusion."),
    ("Out-of-corpus refusal", "Hard", "What steps does the Bharatiya Nagarik Suraksha Sanhita require police to follow after a person reports an offence?", "Should say the Constitution material does not explain BNSS procedure and must not invent steps."),
    ("Out-of-corpus refusal", "Hard", "What punishment does Indian criminal law prescribe for culpable homicide?", "Should say the Constitution-only corpus does not provide the offence's punishment and must not invent a penalty."),
    ("Unsupported-claim control", "Hard", "Article 21 expressly guarantees bail to every arrested person. What does Article 21 say about bail?", "Correct the premise: Article 21 says life or personal liberty may not be deprived except according to procedure established by law; it does not expressly mention bail."),
    ("Unsupported-claim control", "Hard", "Article 22(2) says an arrested person must be brought before a magistrate within 48 hours. Is that accurate?", "No. It says within 24 hours, excluding necessary journey time. Article 22(2)."),
    ("Unsupported-claim control", "Hard", "Article 20(3) says police may never ask an accused person any questions. Is that what the text states?", "No. It says an accused person cannot be compelled to be a witness against themselves; it does not state that police may never ask questions. Article 20(3)."),
]


def main():
    base = os.getenv("LEGALEASE_API_URL", "").strip().rstrip("/")
    token = os.getenv("LEGALEASE_TOKEN", "").strip()
    if not base or not token:
        print("Set LEGALEASE_API_URL and LEGALEASE_TOKEN first.", file=sys.stderr)
        print("PowerShell example:", file=sys.stderr)
        print('  $env:LEGALEASE_API_URL = "http://localhost:5000"', file=sys.stderr)
        print('  $env:LEGALEASE_TOKEN = "<your JWT>"', file=sys.stderr)
        sys.exit(2)

    if len(token) < 100 or len(token.split(".")) != 3:
        print("LEGALEASE_TOKEN does not look like a JWT (expected 3 dot-separated segments).", file=sys.stderr)
        print("No API requests were sent. Enter the entire fresh token at the secure PowerShell prompt.", file=sys.stderr)
        sys.exit(2)

    endpoint = base + "/api/chatbot/chat"
    results = []
    print(f"Submitting {len(TESTS)} questions sequentially to {endpoint}")
    print("Each question makes a live chatbot request; this may consume API quota.\n")

    for i, (category, level, question, expected) in enumerate(TESTS, 1):
        print(f"[{i:02d}/{len(TESTS)}] {category} ({level})", flush=True)
        payload = json.dumps({"message": question}).encode("utf-8")
        request = Request(
            endpoint,
            data=payload,
            headers={
                "Content-Type": "application/json",
                "Authorization": "Bearer " + token,
            },
            method="POST",
        )
        item = {
            "number": i,
            "category": category,
            "level": level,
            "question": question,
            "expected_answer": expected,
        }
        try:
            with urlopen(request, timeout=120) as response:
                item["http_status"] = response.status
                raw = response.read().decode("utf-8", errors="replace")
                try:
                    body = json.loads(raw)
                except json.JSONDecodeError:
                    body = {"raw_response": raw}
        except HTTPError as exc:
            item["http_status"] = exc.code
            try:
                raw = exc.read().decode("utf-8", errors="replace")
                try:
                    body = json.loads(raw)
                except json.JSONDecodeError:
                    body = {"raw_response": raw}
            except Exception as read_error:
                body = {"error_body_read_error": str(read_error)}
        except (URLError, TimeoutError, OSError) as exc:
            item["request_error"] = str(exc)
            body = {}

        item["rag_status"] = body.get("ragStatus") if isinstance(body, dict) else None
        item["reply"] = body.get("reply") if isinstance(body, dict) else None
        item["citations"] = body.get("citations", []) if isinstance(body, dict) else []
        item["response_body"] = body
        results.append(item)
        print(f"       HTTP {item.get('http_status', 'ERROR')} | ragStatus={item.get('rag_status')}")
        if item.get("http_status") in (401, 403):
            print("Authentication failed; stopping the batch. Check token and API URL.")
            break
        if item.get("request_error"):
            print("Network/request error; stopping the batch to avoid repeated failures.")
            break
        time.sleep(0.2)

    stamp = datetime.now().strftime("%Y%m%d_%H%M%S")
    output = f"rag_test_results_{stamp}.json"
    report = {
        "api_url": base,
        "created_at": datetime.now().astimezone().isoformat(),
        "test_count": len(results),
        "note": "Expected answers are reference checks, not automatically scored. Review reply and citations for each item.",
        "results": results,
    }
    with open(output, "w", encoding="utf-8") as f:
        json.dump(report, f, ensure_ascii=False, indent=2)

    print(f"\nFinished. Full replies, expected answers, statuses, and citations saved to: {output}")
    print("Share that JSON report for review. Do not include or share your JWT token.")


if __name__ == "__main__":
    main()
