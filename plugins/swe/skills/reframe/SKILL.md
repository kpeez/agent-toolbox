---
name: reframe
description: "Teach the expert words for what the user is building, borrow terms from neighboring fields that solved the same problem, and rewrite the description with them. Use for /swe:reframe."
argument-hint: "<what you are building>"
disable-model-invocation: true
---

# Reframe

Teach the user the expert words for what they are building. Start from their own files, code, and description, not a summary.

If their description could name more than one problem, first list the two or three problems it could be. For each candidate problem, give the one term that names it and the sign that tells it apart from the others. Pick the most likely problem, state why you picked it, and teach the words for that problem.

1. Give 8 to 12 terms, ranked by how much each term changes what gets built. For each term, give the word and its meaning in one plain sentence, the part of the user's description it names, one real project, paper, or system that uses it that way with a link, and what the term lets the user ask an agent to build.
2. Pick 2 or 3 neighboring fields that solved the same shape of problem under other names. For each field, state what carries over, where the analogy breaks, and which terms come back.
3. Name what the user did not mention yet needs to account for.
4. Rewrite the user's description with the new words.

Open every link and confirm it uses the term that way. Cut any citation you cannot confirm. Omit filler.
