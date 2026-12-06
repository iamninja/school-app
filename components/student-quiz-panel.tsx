"use client";

import { getErrorMessage } from "@/lib/expected-error";
import * as React from "react";
import { format } from "date-fns";
import { el, enUS } from "date-fns/locale";
import { toast } from "sonner";

import {
  getQuizForTakingAction,
  getQuizReviewAction,
  submitQuizAttemptAction,
} from "@/app/student-dashboard/quiz-actions";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { MathText } from "@/components/math-text";
import { PortalHistoryDialog } from "@/components/portal-history-dialog";
import { QuizQuestionImage } from "@/components/quiz-question-image";
import { QuizReviewAnswers } from "@/components/quiz-review-answers";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { MAX_SHORT_ANSWER_CHARS } from "@/lib/quiz-limits";
import type {
  QuizAnswerInput,
  QuizAttemptReview,
  QuizForTaking,
  QuizSummary,
} from "@/lib/types/database";

type ViewState =
  | { mode: "list" }
  | { mode: "taking"; quiz: QuizForTaking }
  | { mode: "review"; review: QuizAttemptReview };

const RECENT_PREVIEW_COUNT = 5;

const LABELS = {
  el: {
    dateFnsLocale: el,
    loadQuizError: "Αποτυχία φόρτωσης τεστ",
    loadReviewError: "Αποτυχία φόρτωσης ανασκόπησης",
    answerAllQuestions: (remaining: number) =>
      `Παρακαλώ απαντήστε σε όλες τις ερωτήσεις (απομένουν ${remaining})`,
    autoSubmitted: "Ο χρόνος τελείωσε — το τεστ υποβλήθηκε αυτόματα",
    submitted: "Το τεστ υποβλήθηκε",
    submitError: "Αποτυχία υποβολής τεστ",
    yourAnswer: "Η απάντησή σας",
    cancel: "Ακύρωση",
    submitting: "Γίνεται υποβολή...",
    submitQuiz: "Υποβολή τεστ",
    review: "Ανασκόπηση",
    score: "Βαθμός:",
    bestAttemptScore: "Καλύτερη προσπάθεια:",
    attemptsUsed: (count: number) => `${count} προσπάθειες`,
    firstAttempt: "Πρώτη προσπάθεια",
    bestAttempt: "Καλύτερη προσπάθεια",
    backToQuizzes: "Πίσω στα τεστ",
    retakeQuiz: "Επανάληψη τεστ",
    retake: "Επανάληψη",
    startQuiz: "Έναρξη τεστ",
    dueBy: "Προθεσμία",
    quizzesTitle: "Τεστ",
    history: "Ιστορικό",
    noQuizzesYet: "Δεν έχουν ανατεθεί τεστ ακόμα.",
  },
  en: {
    dateFnsLocale: enUS,
    loadQuizError: "Failed to load the quiz",
    loadReviewError: "Failed to load the review",
    answerAllQuestions: (remaining: number) =>
      `Please answer every question (${remaining} left)`,
    autoSubmitted: "Time's up — the quiz was submitted automatically",
    submitted: "Quiz submitted",
    submitError: "Failed to submit the quiz",
    yourAnswer: "Your answer",
    cancel: "Cancel",
    submitting: "Submitting...",
    submitQuiz: "Submit quiz",
    review: "Review",
    score: "Score:",
    bestAttemptScore: "Best attempt:",
    attemptsUsed: (count: number) => `${count} attempts`,
    firstAttempt: "First attempt",
    bestAttempt: "Best attempt",
    backToQuizzes: "Back to quizzes",
    retakeQuiz: "Retake quiz",
    retake: "Retake",
    startQuiz: "Start quiz",
    dueBy: "Due",
    quizzesTitle: "Quizzes",
    history: "History",
    noQuizzesYet: "No quizzes assigned yet.",
  },
};

function formatRemainingTime(totalSeconds: number): string {
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}:${String(seconds).padStart(2, "0")}`;
}

export function StudentQuizPanel({
  quizzes: initialQuizzes,
  demoReviews,
  locale = "el",
}: {
  quizzes: QuizSummary[];
  // Canned per-quiz review data for the public /demo page, which has no
  // backend to call getQuizReviewAction against. Real callers never pass
  // this, so handleViewReview falls through to the real action as usual.
  demoReviews?: Record<string, QuizAttemptReview>;
  locale?: "en" | "el";
}) {
  const labels = LABELS[locale];
  const [quizzes, setQuizzes] = React.useState(initialQuizzes);
  const [view, setView] = React.useState<ViewState>({ mode: "list" });
  const [isLoading, setIsLoading] = React.useState(false);
  const [answers, setAnswers] = React.useState<
    Record<string, QuizAnswerInput>
  >({});
  const [isSubmitting, setIsSubmitting] = React.useState(false);
  const [remainingSeconds, setRemainingSeconds] = React.useState<
    number | null
  >(null);

  const handleTakeQuiz = async (quizId: string) => {
    setIsLoading(true);
    try {
      const quiz = await getQuizForTakingAction(quizId);
      setAnswers({});
      setView({ mode: "taking", quiz });
    } catch (error: unknown) {
      toast.error(
        getErrorMessage(error, labels.loadQuizError),
      );
    } finally {
      setIsLoading(false);
    }
  };

  const handleViewReview = async (quizId: string) => {
    const demoReview = demoReviews?.[quizId];
    if (demoReview) {
      setView({ mode: "review", review: demoReview });
      return;
    }
    setIsLoading(true);
    try {
      const review = await getQuizReviewAction(quizId);
      setView({ mode: "review", review });
    } catch (error: unknown) {
      toast.error(
        getErrorMessage(error, labels.loadReviewError),
      );
    } finally {
      setIsLoading(false);
    }
  };

  const handleAnswerChange = (
    questionId: string,
    patch: Partial<QuizAnswerInput>,
  ) => {
    setAnswers((prev) => ({
      ...prev,
      [questionId]: { ...prev[questionId], ...patch, questionId },
    }));
  };

  const handleSubmitQuiz = async (options?: { auto?: boolean }) => {
    if (view.mode !== "taking") {
      return;
    }

    const auto = options?.auto ?? false;

    if (!auto) {
      const unanswered = view.quiz.questions.filter((question) => {
        const answer = answers[question.id];
        return (
          !answer || (!answer.selectedOptionId && !answer.textAnswer?.trim())
        );
      });

      if (unanswered.length > 0) {
        toast.error(labels.answerAllQuestions(unanswered.length));
        return;
      }
    }

    setIsSubmitting(true);
    try {
      const review = await submitQuizAttemptAction(
        view.quiz.id,
        Object.values(answers),
      );
      setQuizzes((prev) =>
        prev.map((quiz) =>
          quiz.id === review.quizId
            ? {
                ...quiz,
                completed: true,
                score: review.score,
                maxScore: review.maxScore,
                submittedAt: review.submittedAt,
                bestScore: review.best?.score ?? review.score,
                attemptsUsed: review.attemptsUsed,
                maxAttempts: review.maxAttempts,
                canRetake: review.canRetake,
              }
            : quiz,
        ),
      );
      setView({ mode: "review", review });
      toast.success(auto ? labels.autoSubmitted : labels.submitted);
    } catch (error: unknown) {
      toast.error(
        getErrorMessage(error, labels.submitError),
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  // Keeps a ref to the latest handleSubmitQuiz closure (fresh `answers`
  // included) so the countdown effect below can trigger an auto-submit
  // without needing to restart the interval every time an answer changes.
  const handleSubmitQuizRef = React.useRef(handleSubmitQuiz);
  React.useEffect(() => {
    handleSubmitQuizRef.current = handleSubmitQuiz;
  });

  React.useEffect(() => {
    if (
      view.mode !== "taking" ||
      view.quiz.timeLimitMinutes === null ||
      !view.quiz.startedAt
    ) {
      // Resets the countdown when leaving a timed quiz or entering an
      // untimed one - there's no external subscription to unsubscribe from
      // here, just a derived value that needs to stop showing stale time.
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setRemainingSeconds(null);
      return;
    }

    const deadline =
      Date.parse(view.quiz.startedAt) + view.quiz.timeLimitMinutes * 60_000;
    let hasAutoSubmitted = false;

    const tick = () => {
      const secondsLeft = Math.max(
        0,
        Math.round((deadline - Date.now()) / 1000),
      );
      setRemainingSeconds(secondsLeft);
      if (secondsLeft <= 0 && !hasAutoSubmitted) {
        hasAutoSubmitted = true;
        handleSubmitQuizRef.current({ auto: true });
      }
    };

    tick();
    const intervalId = setInterval(tick, 1000);
    return () => clearInterval(intervalId);
  }, [view]);

  if (view.mode === "taking") {
    return (
      <Card>
        <CardHeader className="flex flex-row items-center justify-between gap-2">
          <CardTitle>
            <MathText text={view.quiz.title} />
          </CardTitle>
          {remainingSeconds !== null && (
            <Badge variant={remainingSeconds <= 60 ? "destructive" : "outline"}>
              {formatRemainingTime(remainingSeconds)}
            </Badge>
          )}
        </CardHeader>
        <CardContent className="space-y-6">
          {view.quiz.questions.map((question, index) => (
            <div
              key={question.id}
              className="space-y-3 rounded-lg border p-3"
            >
              <p className="text-sm font-medium">
                {index + 1}. <MathText text={question.questionText} />
              </p>
              {question.imageUrl && (
                <QuizQuestionImage imageUrl={question.imageUrl} />
              )}
              {question.questionType === "short_answer" ? (
                <Input
                  value={answers[question.id]?.textAnswer ?? ""}
                  onChange={(event) =>
                    handleAnswerChange(question.id, {
                      textAnswer: event.target.value,
                    })
                  }
                  placeholder={labels.yourAnswer}
                  maxLength={MAX_SHORT_ANSWER_CHARS}
                />
              ) : (
                <RadioGroup
                  value={answers[question.id]?.selectedOptionId ?? ""}
                  onValueChange={(value) =>
                    handleAnswerChange(question.id, {
                      selectedOptionId: value,
                    })
                  }
                >
                  {question.options.map((option) => (
                    <div key={option.id} className="flex items-center gap-2">
                      <RadioGroupItem
                        value={option.id}
                        id={`answer-${option.id}`}
                      />
                      <Label
                        htmlFor={`answer-${option.id}`}
                        className="text-sm font-normal"
                      >
                        <MathText text={option.optionText} />
                      </Label>
                    </div>
                  ))}
                </RadioGroup>
              )}
            </div>
          ))}
          <div className="flex gap-2">
            <Button
              variant="outline"
              onClick={() => setView({ mode: "list" })}
            >
              {labels.cancel}
            </Button>
            <Button
              onClick={() => handleSubmitQuiz()}
              disabled={isSubmitting}
              className="flex-1"
            >
              {isSubmitting ? labels.submitting : labels.submitQuiz}
            </Button>
          </div>
        </CardContent>
      </Card>
    );
  }

  if (view.mode === "review") {
    return (
      <Card>
        <CardHeader>
          <CardTitle>
            <MathText text={view.review.quizTitle} /> — {labels.review}
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant="outline" className="text-base font-bold">
              {labels.score} {view.review.score} / {view.review.maxScore}
            </Badge>
            {view.review.best && (
              <Badge className="text-base font-bold">
                {labels.bestAttemptScore} {view.review.best.score} /{" "}
                {view.review.maxScore}
              </Badge>
            )}
          </div>
          {view.review.attemptsUsed > 1 && (
            <p className="text-sm text-muted-foreground">
              {labels.attemptsUsed(view.review.attemptsUsed)}
            </p>
          )}
          {view.review.best ? (
            <Tabs defaultValue="first">
              <TabsList>
                <TabsTrigger value="first">{labels.firstAttempt}</TabsTrigger>
                <TabsTrigger value="best">{labels.bestAttempt}</TabsTrigger>
              </TabsList>
              <TabsContent value="first">
                <QuizReviewAnswers
                  answers={view.review.answers}
                  locale={locale}
                />
              </TabsContent>
              <TabsContent value="best">
                <QuizReviewAnswers
                  answers={view.review.best.answers}
                  locale={locale}
                />
              </TabsContent>
            </Tabs>
          ) : (
            <QuizReviewAnswers answers={view.review.answers} locale={locale} />
          )}
          <div className="flex gap-2">
            <Button
              variant="outline"
              onClick={() => setView({ mode: "list" })}
            >
              {labels.backToQuizzes}
            </Button>
            {view.review.canRetake && (
              <Button
                disabled={isLoading}
                onClick={() => handleTakeQuiz(view.review.quizId)}
              >
                {labels.retakeQuiz}
              </Button>
            )}
          </div>
        </CardContent>
      </Card>
    );
  }

  const renderQuizRow = (quiz: QuizSummary) => (
    <div
      key={quiz.id}
      className="flex items-center justify-between rounded-md border px-3 py-2"
    >
      <div>
        <p className="text-sm font-medium">
          <MathText text={quiz.title} />
        </p>
        <p className="text-xs text-muted-foreground">
          {quiz.className ||
            (quiz.submittedAt
              ? format(new Date(quiz.submittedAt), "d MMMM yyyy", {
                  locale: labels.dateFnsLocale,
                })
              : "")}
          {!quiz.completed && quiz.dueDate
            ? ` · ${labels.dueBy} ${format(new Date(`${quiz.dueDate}T12:00:00`), "d MMMM", {
                locale: labels.dateFnsLocale,
              })}`
            : ""}
        </p>
      </div>
      {quiz.quizDeleted ? (
        <Badge variant="outline">
          {quiz.score} / {quiz.maxScore}
        </Badge>
      ) : quiz.completed ? (
        <div className="flex flex-wrap items-center gap-2">
          <Badge variant="outline">
            {labels.score} {quiz.score} / {quiz.maxScore}
          </Badge>
          {quiz.attemptsUsed > 1 && (
            <Badge>
              {labels.bestAttemptScore} {quiz.bestScore} / {quiz.maxScore}
            </Badge>
          )}
          <Button
            variant="outline"
            size="sm"
            disabled={isLoading}
            onClick={() => handleViewReview(quiz.id)}
          >
            {labels.review}
          </Button>
          {quiz.canRetake && (
            <Button
              size="sm"
              disabled={isLoading}
              onClick={() => handleTakeQuiz(quiz.id)}
            >
              {labels.retake}
            </Button>
          )}
        </div>
      ) : (
        <Button
          size="sm"
          disabled={isLoading}
          onClick={() => handleTakeQuiz(quiz.id)}
        >
          {labels.startQuiz}
        </Button>
      )}
    </div>
  );

  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between gap-4">
        <CardTitle>{labels.quizzesTitle}</CardTitle>
        {quizzes.length > RECENT_PREVIEW_COUNT ? (
          <PortalHistoryDialog
            triggerLabel={labels.history}
            title={labels.quizzesTitle}
          >
            {quizzes.map(renderQuizRow)}
          </PortalHistoryDialog>
        ) : null}
      </CardHeader>
      <CardContent>
        {quizzes.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            {labels.noQuizzesYet}
          </p>
        ) : (
          <div className="space-y-2">
            {quizzes.slice(0, RECENT_PREVIEW_COUNT).map(renderQuizRow)}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
