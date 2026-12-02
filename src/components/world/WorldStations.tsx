import type { WorldSection } from '@/lib/worlds/types';

/**
 * Empty scroll stations for a route world on a league page. The 3D scene's
 * conductor measures one element per station id, and the route tier gives each
 * one viewport (globals.css, `html.world-route-live`); outside the route tier
 * they have no height, so nothing renders under the league hub.
 */
export default function WorldStations({ sections }: { sections: readonly WorldSection[] }) {
  return (
    <>
      {sections.map(({ id }) => (
        <section key={id} id={id} aria-hidden="true" className="scroll-mt-24" />
      ))}
    </>
  );
}
