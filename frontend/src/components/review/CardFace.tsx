import type { ReviewCard } from '../../types';
import { api } from '../../api/client';
import { InlineMarkdown, Markdown, TeX } from '../Markdown';

export const KIND_NAME: Record<ReviewCard['kind'], string> = { term: '术语', highlight: '划线', formula: '公式', quiz: '题目' };

/** A term inside its sentence, marked. */
function InContext({ text, term }: { text: string; term: string }) {
  const body = term.trim().split(/[\s-]+/).map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('[\\s-]+');
  const m = body ? new RegExp(body, 'i').exec(text) : null;
  if (!m) return <>{text}</>;
  return (
    <>
      {text.slice(0, m.index)}
      <mark>{m[0]}</mark>
      {text.slice(m.index + m[0].length)}
    </>
  );
}

/** The passage with its gap: a blank to fill, then the word that was there. */
function Gap({ text, answer }: { text: string; answer?: string }) {
  const [a, b] = text.split('____');
  return (
    <>
      {a}
      {answer ? <mark>{answer}</mark> : <span className="rv-gap" aria-label="空格" />}
      {b}
    </>
  );
}

/** The question side. */
export function Front({ card, shown }: { card: ReviewCard; shown: boolean }) {
  if (card.kind === 'formula')
    return (
      <>
        <p className="rv-ask">{shown ? '对一对' : '写得出这个公式吗？每个量是什么？为什么需要它？'}</p>
        <h3 className="rv-word">{card.name}</h3>
      </>
    );
  if (card.kind === 'quiz')
    return (
      <div className="rv-question">
        <Markdown text={card.q ?? ''} />
      </div>
    );
  if (card.kind === 'term')
    return (
      <>
        <p className="rv-ask">{card.ask}</p>
        <h3 className="rv-word">{card.front}</h3>
        {card.context && (
          <p className="rv-context">
            <InContext text={card.context} term={card.front ?? ''} />
          </p>
        )}
      </>
    );
  const gap = card.front?.includes('____');
  return (
    <>
      <p className="rv-ask">{card.ask}</p>
      <p className={`rv-passage hl-${card.color ?? 'yellow'}`}>{gap ? <Gap text={card.front ?? ''} answer={shown ? card.back : undefined} /> : card.front}</p>
      {gap && card.hint && !shown && <p className="rv-hint">{card.hint}</p>}
    </>
  );
}

function Part({ label, text }: { label: string; text?: string }) {
  if (!text) return null;
  return (
    <section>
      <h4>{label}</h4>
      <Markdown text={text} />
    </section>
  );
}

/** The answer side. */
export function Back({ card }: { card: ReviewCard }) {
  if (card.kind === 'formula')
    return (
      <div className="rv-formula">
        <div className="rv-tex">
          <TeX src={card.tex ?? ''} display />
        </div>
        {card.image && (
          <figure className="rv-print">
            <img src={api.cardImageUrl(card.id)} alt="文档里的原公式" draggable={false} />
            <figcaption>文档里印的样子，和上面对一对</figcaption>
          </figure>
        )}
        {!!card.parts?.length && (
          <dl className="rv-parts">
            {card.parts.map((p, i) => (
              <div key={i}>
                <dt>
                  <TeX src={p.sym} display={false} />
                </dt>
                <dd>
                  <b>{p.name}</b>
                  {p.unit && <small>{p.unit}</small>}
                  <span>
                    <InlineMarkdown text={p.means} />
                  </span>
                </dd>
              </div>
            ))}
          </dl>
        )}
        <Part label="为什么需要它" text={card.why} />
        <Part label="为什么是这个样子" text={card.how} />
        <Part label="什么时候用" text={card.when} />
        <Part label="容易错在" text={card.slip} />
      </div>
    );
  if (card.kind === 'quiz')
    return (
      <>
        {typeof card.answer === 'string' && (
          <div className="rv-answer">
            <Markdown text={card.answer} />
          </div>
        )}
        {card.why && <Markdown text={card.why} />}
      </>
    );
  const gap = card.front?.includes('____');
  return (
    <>
      <p className="rv-answer">{gap ? card.hint : card.back}</p>
      {card.meaning && <p className="rv-meaning">{card.meaning}</p>}
      {card.note && <p className="rv-meaning">{card.kind === 'highlight' ? `你写的：${card.note}` : card.note}</p>}
    </>
  );
}
