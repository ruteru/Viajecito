import { MapPlaceholder } from './kit';
import { useApp } from './context';
import { useSheetInset } from './insets';

/** The map of the screens: the real one when the phone provides it (services.MapView), the drawn placeholder in tests and while it loads. */
export default function MapSurface(props) {
  const { services } = useApp();
  const Real = services?.MapView;
  const inset = useSheetInset();
  return Real ? <Real {...props} bottomInset={inset} /> : <MapPlaceholder {...props} />;
}
