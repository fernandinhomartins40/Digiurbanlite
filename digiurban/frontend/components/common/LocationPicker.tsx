'use client';

import { useState, useEffect } from 'react';
import dynamic from 'next/dynamic';
import { Button } from '@/components/ui/button';
import { MapPin, Loader2, Check, AlertCircle, X, Home } from 'lucide-react';
import { toast } from 'sonner';

// alfinete para confirmar o local (Google Maps se ligado; senão OpenStreetMap)
const PinConfirmMap = dynamic(() => import('@/components/maps/PinConfirmMap'), {
  ssr: false,
  loading: () => <div className="h-[260px] w-full rounded-lg bg-gray-100" />,
});

export interface LocationData {
  latitude: number;
  longitude: number;
  address?: string;
  isGPS?: boolean; // Indica se foi obtido via GPS (mais preciso)
  /** GPS do celular ou alfinete tocado/arrastado: dado próprio, guardado sem prazo */
  source?: 'GPS' | 'PIN';
  /** a pessoa confirmou o ponto (GPS ou toque no alfinete) */
  confirmed?: boolean;
  /** veio do endereço do cadastro: ao confirmar, vira a casa marcada no mapa */
  fromHome?: boolean;
}

interface LocationPickerProps {
  value?: LocationData | null;
  onChange: (location: LocationData | null) => void;
  required?: boolean;
  serviceName?: string;
  autoCapture?: boolean; // Captura GPS automaticamente ao montar
  /** sem GPS e sem endereço achado: a pessoa segue com o endereço que escreveu */
  onSkip?: () => void;
}

export function LocationPicker({ value, onChange, required, serviceName, autoCapture = false, onSkip }: LocationPickerProps) {
  const [loading, setLoading] = useState(false);
  const [hasLocation, setHasLocation] = useState(!!value);
  const [error, setError] = useState<string | null>(null);
  const [autoCaptureDone, setAutoCaptureDone] = useState(false);

  useEffect(() => {
    setHasLocation(!!value);
  }, [value]);

  // Captura automática ao montar componente (se habilitado e necessário)
  useEffect(() => {
    if (autoCapture && !value && !autoCaptureDone && !loading) {
      setAutoCaptureDone(true);
      handleGetLocation();
    }
  }, [autoCapture, value, autoCaptureDone, loading]);

  /**
   * Geocodificação reversa automática usando BigDataCloud (gratuito, sem API key)
   * Fallback para Nominatim se BigDataCloud falhar
   */
  const reverseGeocode = async (lat: number, lng: number): Promise<string | undefined> => {
    try {
      // Opção 1: BigDataCloud - Gratuito, sem API key, ilimitado
      const bdcResponse = await fetch(
        `https://api.bigdatacloud.net/data/reverse-geocode-client?latitude=${lat}&longitude=${lng}&localityLanguage=pt`
      );

      if (bdcResponse.ok) {
        const data = await bdcResponse.json();

        // Usar localityLanguage para obter nome da rua em português
        // BigDataCloud retorna informações hierárquicas em 'localityInfo'
        const streetName = data.localityInfo?.administrative?.find((item: any) =>
          item.adminLevel === 8 || item.description?.includes('road') || item.description?.includes('street')
        )?.name;

        const neighborhood = data.localityInfo?.administrative?.find((item: any) =>
          item.adminLevel === 7 || item.description?.includes('suburb') || item.description?.includes('neighbourhood')
        )?.name;

        // Montar endereço COMPLETO com rua, bairro, cidade e estado
        const parts = [
          streetName,
          neighborhood,
          data.locality || data.city,
          data.principalSubdivision
        ].filter(Boolean);

        if (parts.length > 0) {
          return parts.join(', ');
        }
      }
    } catch (error) {
      console.warn('BigDataCloud falhou, tentando Nominatim:', error);
    }

    try {
      // Fallback: Nominatim (OpenStreetMap) - Solicitar addressdetails
      const nominatimResponse = await fetch(
        `https://nominatim.openstreetmap.org/reverse?lat=${lat}&lon=${lng}&format=json&addressdetails=1`,
        {
          headers: {
            'User-Agent': 'DigiUrban/1.0'
          }
        }
      );

      if (nominatimResponse.ok) {
        const data = await nominatimResponse.json();

        // Extrair componentes do endereço para montar manualmente
        const address = data.address || {};
        const parts = [
          address.road || address.street,
          address.house_number,
          address.suburb || address.neighbourhood,
          address.city || address.town || address.village,
          address.state
        ].filter(Boolean);

        if (parts.length > 0) {
          return parts.join(', ');
        }

        // Fallback: usar display_name se não conseguir extrair componentes
        return data.display_name;
      }
    } catch (error) {
      console.warn('Nominatim falhou:', error);
    }

    return undefined;
  };

  const handleGetLocation = async () => {
    if (!navigator.geolocation) {
      toast.error('Este aparelho não informa a localização');
      setError('Este aparelho não informa a localização');
      return;
    }

    setLoading(true);
    setError(null);

    // Tentar primeiro com alta precisão
    navigator.geolocation.getCurrentPosition(
      async (position) => {
        const lat = position.coords.latitude;
        const lng = position.coords.longitude;

        // Geocodificação reversa automática
        const address = await reverseGeocode(lat, lng);

        const location: LocationData = {
          latitude: lat,
          longitude: lng,
          address,
          isGPS: true, // Marcar como GPS para indicar alta precisão
          source: 'GPS',
          confirmed: true
        };

        onChange(location);
        setHasLocation(true);
        setLoading(false);

        if (address) {
          toast.success(`Local marcado: ${address}`);
        } else {
          toast.success('Local marcado');
        }
      },
      (error) => {
        // Se falhar com alta precisão, tentar com baixa precisão (mais rápido)
        if (error.code === error.TIMEOUT) {
          navigator.geolocation.getCurrentPosition(
            async (position) => {
              const lat = position.coords.latitude;
              const lng = position.coords.longitude;

              const address = await reverseGeocode(lat, lng);

              const location: LocationData = {
                latitude: lat,
                longitude: lng,
                address,
                isGPS: true, // Marcar como GPS mesmo em modo rápido
                source: 'GPS',
                confirmed: true
              };

              onChange(location);
              setHasLocation(true);
              setLoading(false);

              toast.success(address ? `Local marcado: ${address}` : 'Local marcado');
            },
            (error2) => {
              setLoading(false);
              let errorMessage = 'Não achamos onde você está.';

              switch (error2.code) {
                case error2.PERMISSION_DENIED:
                  errorMessage = 'O celular não liberou a sua localização. Libere nas configurações e tente de novo.';
                  break;
                case error2.POSITION_UNAVAILABLE:
                  errorMessage = 'Não achamos onde você está. Veja se a localização do celular está ligada.';
                  break;
                case error2.TIMEOUT:
                  errorMessage = 'Não achamos onde você está. Tente de novo.';
                  break;
              }

              setError(errorMessage);
            },
            {
              enableHighAccuracy: false, // Modo rápido
              timeout: 15000,
              maximumAge: 60000 // Aceitar cache de até 1 minuto
            }
          );
        } else {
          setLoading(false);
          let errorMessage = 'Não achamos onde você está.';

          switch (error.code) {
            case error.PERMISSION_DENIED:
              errorMessage = 'O celular não liberou a sua localização. Libere nas configurações e tente de novo.';
              break;
            case error.POSITION_UNAVAILABLE:
              errorMessage = 'Não achamos onde você está. Veja se a localização do celular está ligada.';
              break;
            default:
              errorMessage = 'Não achamos onde você está. Tente de novo.';
          }

          setError(errorMessage);
        }
      },
      {
        enableHighAccuracy: true, // Tentar primeiro com alta precisão
        timeout: 20000, // Aumentado para 20 segundos
        maximumAge: 0 // Não aceitar cache na primeira tentativa
      }
    );
  };

  // Endereço do cadastro: casa já marcada ou sugestão para confirmar no alfinete
  const [homeLoading, setHomeLoading] = useState(false);
  const handleUseHome = async () => {
    setHomeLoading(true);
    setError(null);
    try {
      const res = await fetch('/api/citizen/location/home', { credentials: 'include' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Não foi possível usar o endereço do cadastro');
      if (data.confirmed) {
        onChange({ latitude: data.latitude, longitude: data.longitude, address: data.address, source: data.source === 'GPS' ? 'GPS' : 'PIN', confirmed: true, fromHome: true });
      } else if (data.suggestion) {
        onChange({ latitude: data.suggestion.latitude, longitude: data.suggestion.longitude, address: data.address, confirmed: false, fromHome: true });
        toast.info('Confira no mapa e toque no alfinete para confirmar.');
      } else {
        throw new Error(data.address ? 'Não achamos o endereço do seu cadastro no mapa.' : 'Seu cadastro não tem endereço.');
      }
      setHasLocation(true);
    } catch (err: any) {
      setError(err.message);
    } finally {
      setHomeLoading(false);
    }
  };

  // Tocar no alfinete confirma; arrastar confirma o novo ponto
  const handleConfirmPin = async (point: { latitude: number; longitude: number }, moved: boolean) => {
    if (!value) return;
    const next: LocationData = {
      ...value,
      latitude: point.latitude,
      longitude: point.longitude,
      source: moved || value.source !== 'GPS' ? 'PIN' : 'GPS',
      isGPS: moved ? false : value.isGPS,
      confirmed: true,
    };
    onChange(next);
    if (!value.confirmed || moved) toast.success('Local confirmado');
    // casa do cadastro confirmada fica guardada para os próximos pedidos
    if (value.fromHome) {
      fetch('/api/citizen/location/home', {
        method: 'PUT',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ latitude: point.latitude, longitude: point.longitude, source: next.source }),
      }).catch(() => undefined);
    }
  };

  const handleRemoveLocation = () => {
    onChange(null);
    setHasLocation(false);
    setError(null);
    toast.info('Localização removida');
  };

  return (
    <div className="space-y-3">
      <div className="space-y-1">
        <p className="text-sm font-medium text-gray-900">
          Onde é? {required && <span className="text-red-500">*</span>}
        </p>
        {!hasLocation && <p className="text-sm text-gray-600">Marque o lugar para a equipe chegar no ponto certo.</p>}
      </div>

      {!hasLocation ? (
        <div className="space-y-2">
          <Button
            type="button"
            variant="outline"
            onClick={handleGetLocation}
            disabled={loading}
            className="w-full border-blue-300 hover:bg-blue-50"
          >
            {loading ? (
              <>
                <Loader2 className="h-4 w-4 mr-2 animate-spin" />
                Procurando onde você está...
              </>
            ) : (
              <>
                <MapPin className="h-4 w-4 mr-2" />
                Estou no local agora
              </>
            )}
          </Button>

          <Button type="button" variant="outline" onClick={handleUseHome} disabled={homeLoading || loading} className="w-full">
            {homeLoading ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : <Home className="h-4 w-4 mr-2" />}
            É no endereço do meu cadastro
          </Button>

          {error && (
            <div className="flex items-start gap-2 p-3 bg-red-50 border border-red-200 rounded-lg">
              <AlertCircle className="h-4 w-4 text-red-600 flex-shrink-0 mt-0.5" />
              <p role="alert" className="text-sm text-red-800">{error}</p>
            </div>
          )}

          {error && onSkip && (
            <Button type="button" variant="outline" onClick={onSkip} className="h-auto min-h-10 w-full whitespace-normal">
              Continuar sem marcar no mapa
            </Button>
          )}
        </div>
      ) : (
        <div className="space-y-2">
          <div className="flex items-center justify-between bg-green-50 border border-green-200 rounded-lg px-4 py-3">
            <div className="flex items-center gap-2 flex-1 min-w-0">
              <Check className="h-5 w-5 text-green-600 flex-shrink-0" />
              <div className="flex-1 min-w-0">
                <div className="flex items-center gap-2">
                  <p className="text-sm font-medium text-green-900">
                    {value?.confirmed || value?.isGPS ? 'Local marcado' : 'Falta confirmar o local'}
                  </p>
                </div>
                {value?.address && (
                  <p className="text-xs text-green-700 mt-1 line-clamp-2">
                    {value.address}
                  </p>
                )}
              </div>
            </div>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              aria-label="Tirar este local"
              onClick={handleRemoveLocation}
              className="text-red-600 hover:text-red-800 hover:bg-red-100 flex-shrink-0"
            >
              <X className="h-4 w-4" />
            </Button>
          </div>

          {value && (
            <PinConfirmMap
              point={{ latitude: value.latitude, longitude: value.longitude }}
              confirmed={!!value.confirmed}
              onConfirm={handleConfirmPin}
            />
          )}

        </div>
      )}

      {!required && !hasLocation && (
        <p className="text-xs text-gray-500">
          Opcional: Se preferir, você pode informar a localização do problema para um atendimento mais preciso
        </p>
      )}
    </div>
  );
}
