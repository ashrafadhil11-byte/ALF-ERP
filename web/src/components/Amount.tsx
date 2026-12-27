// The big amount on a money card: "OMR 5,171.017" with a small currency, so thousands still fit half a phone screen.
export function Amount({ text, tone = '' }: { text: string; tone?: string }) {
    const [, cur, num] = /^([A-Z]{3}) (.+)$/.exec(text) || [null, '', text];
    return <p className={`text-xl font-extrabold money ${tone}`}>{cur && <span className="text-[11px] mr-1">{cur}</span>}{num}</p>;
}
