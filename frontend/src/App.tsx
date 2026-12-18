import { useEffect, useState } from "react";

export default function App() {
  const [message, setMessage] = useState("Checking the server...");

  useEffect(() => {
    fetch("/api/auth/me")
      .then((res) => setMessage(`The API answered with status ${res.status}`))
      .catch(() => setMessage("Could not reach the API"));
  }, []);

  return (
    <div className="flex min-h-screen items-center justify-center bg-green-50">
      <div className="rounded-xl bg-white p-8 shadow">
        <h1 className="text-2xl font-bold text-green-800">Samrat Steel</h1>
        <p className="mt-2 text-gray-600">{message}</p>
      </div>
    </div>
  );
}
