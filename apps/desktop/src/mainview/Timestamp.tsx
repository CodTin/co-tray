export function Timestamp({ value }: { value: string }) {
  return <time dateTime={value}>{value.slice(0, 19).replace("T", " ")} UTC</time>;
}
