import { BBF } from "../data/contact";

// "Bondhu Britto Foundation" with its logo on the left, for use inside a sentence
export default function BbfName({ name, size = "h-5 w-5" }) {
  return (
    <span className="inline-flex items-center gap-1 whitespace-nowrap align-middle">
      {BBF.logo && <img src={BBF.logo} alt="" className={`${size} shrink-0 rounded-full object-contain ring-1 ring-gray-200`} />}
      {name}
    </span>
  );
}
