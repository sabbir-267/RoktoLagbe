import logo from "../../assets/logo.jpeg";

// The support team's picture: the RoktoLagbe logo (no admin's own face or name)
export default function SupportLogo({ size = "h-8 w-8" }) {
  return <img src={logo} alt="" className={`${size} shrink-0 rounded-full bg-white object-cover ring-1 ring-gray-200`} />;
}
