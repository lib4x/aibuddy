export default function CTA() {
  return (
    <section className="mx-auto max-w-4xl px-6 py-24 text-center">
      <h2 className="text-3xl font-bold">Ready to get started?</h2>
      <p className="mt-4 text-gray-600">Try xcorvus today.</p>
      <button
        className="mt-8 rounded-lg bg-gray-900 px-8 py-3 font-medium text-white hover:bg-gray-800"
        onClick={() => window.open("/pricing", "_self")}
      >
        Start Free
      </button>
    </section>
  );
}
