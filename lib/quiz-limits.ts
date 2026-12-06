/**
 * The longest written (short-answer) quiz answer kept and sent to the AI
 * grader. Short answers are a line or two; the cap stops a pasted essay
 * from costing tokens or burying instructions in bulk. Enforced by the
 * form (maxLength), on submit (cut) and by the grader (skipped above it).
 */
export const MAX_SHORT_ANSWER_CHARS = 2_000;
