import { createRoot } from "react-dom/client";
import "./styles/tokens.css";
import "./styles/app.css";
import { OcrToastApp } from "./components/OcrToastApp";

createRoot(document.getElementById("root")!).render(<OcrToastApp />);
