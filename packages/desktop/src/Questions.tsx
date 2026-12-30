// What Claude asks the person to choose, over the message box, and what they said once it is answered.

import { useMemo, useState } from 'react';
import { refocus } from './focus.ts';
import { Check } from './icons.tsx';
import { answersOf, type Question, questionsOf, type Reply, type ToolItem } from './library.ts';

const NONE: Reply = { picked: [], other: '' };

function One({
  question,
  name,
  reply,
  onReply,
}: {
  question: Question;
  name: string;
  reply: Reply;
  onReply: (to: Reply) => void;
}) {
  const { multiSelect: many } = question;
  const pick = (label: string, on: boolean) => {
    if (!many) return onReply({ picked: [label], other: '' });
    onReply({
      ...reply,
      picked: question.options
        .map((o) => o.label)
        .filter((l) => (l === label ? on : reply.picked.includes(l))),
    });
  };
  return (
    <fieldset className="question">
      <legend>{question.question}</legend>
      {many && <p className="question__many">Pick any that apply</p>}
      {question.options.map(({ label, description }) => (
        <label key={label} className="question__option">
          <input
            type={many ? 'checkbox' : 'radio'}
            name={name}
            checked={reply.picked.includes(label)}
            onChange={(event) => pick(label, event.target.checked)}
          />
          <span className="question__label">{label}</span>
          {description && <span className="question__about">{description}</span>}
          <Check />
        </label>
      ))}
      <input
        type="text"
        className="question__other"
        value={reply.other}
        placeholder="Something else"
        aria-label={`Something else: ${question.question}`}
        // One answer: words of their own take the place of the option.
        onChange={(event) => onReply({ picked: many ? reply.picked : [], other: event.target.value })}
      />
    </fieldset>
  );
}

export function Questions({
  ask,
  onAnswer,
}: {
  ask: ToolItem;
  /** Null when they are skipped. */
  onAnswer: (answers: Record<string, string> | null) => void;
}) {
  const questions = useMemo(() => questionsOf(ask), [ask]);
  const [replies, setReplies] = useState<Record<number, Reply>>({});
  // Answered here, and the chat has not changed yet: a second click must not answer again.
  const [answered, setAnswered] = useState(false);
  const answers = answersOf(
    questions,
    questions.map((_, n) => replies[n] ?? NONE),
  );
  const say = (to: Record<string, string> | null) => {
    setAnswered(true);
    onAnswer(to);
    setTimeout(refocus);
  };
  return (
    <form
      className="asks"
      aria-label="Claude needs you"
      onSubmit={(event) => {
        event.preventDefault();
        if (answers && !answered) say(answers);
      }}
    >
      <div className="asks__questions">
        {questions.map((question, n) => (
          <One
            key={question.question}
            question={question}
            name={`${ask.id}-${n}`}
            reply={replies[n] ?? NONE}
            onReply={(to) => setReplies((had) => ({ ...had, [n]: to }))}
          />
        ))}
      </div>
      <div className="asks__answers">
        <button type="submit" className="button button--primary" disabled={answered || !answers}>
          {questions.length === 1 ? 'Send answer' : 'Send answers'}
        </button>
        <button type="button" className="button" disabled={answered} onClick={() => say(null)}>
          Skip
        </button>
      </div>
    </form>
  );
}

/** Each question with what the person said to it, if they did. */
export function Answered({ item }: { item: ToolItem }) {
  const { answers = {} } = item.input as { answers?: Record<string, string> };
  return (
    <dl className="answered">
      {questionsOf(item).map(({ question }) => (
        <div key={question}>
          <dt>{question}</dt>
          {answers[question] && <dd>{answers[question]}</dd>}
        </div>
      ))}
    </dl>
  );
}
