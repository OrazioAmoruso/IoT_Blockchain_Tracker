/**
 * Scheletro minimo della dashboard (W01).
 *
 * Non mostra spedizioni, eventi o stati: i nodi e il proxy P05 non sono ancora
 * implementati, e dati fittizi non devono apparire come stato reale.
 * La dashboard non contiene credenziali; leggerà i dati tramite GET same-origin
 * verso il proxy di sola lettura.
 */
export function App() {
  return (
    <main style={{ fontFamily: 'system-ui, sans-serif', maxWidth: 640, margin: '3rem auto', padding: '0 1rem' }}>
      <h1>IoT-Blockchain Tracker</h1>
      <p>Dashboard in sola lettura — scheletro di sviluppo.</p>
      <p role="status">
        Nessun dato disponibile: i nodi validatori e il proxy di lettura non sono ancora collegati.
      </p>
    </main>
  );
}
