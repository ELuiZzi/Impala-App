import { useNavigation, useRoute } from 'expo-router';
import { useEffect } from 'react';

/**
 * Quita esta pantalla de la pila cuando ya no hay nada que mostrar (la cola se vació, p. ej. al
 * cambiar de fuente de música). No usa router.back(): si encima hay otra pantalla (Ajustes), back
 * cerraría esa y esta se quedaría arriba, vacía y transparente, tragándose los toques.
 */
export function useCloseWhenEmpty(empty: boolean) {
  const navigation = useNavigation();
  const { key } = useRoute();
  useEffect(() => {
    if (!empty) return;
    // expo-router 58: dispatch ya no acepta una función; se lee el estado y se reinicia sin esta pantalla.
    const state = navigation.getState();
    if (!state) return;
    const routes = state.routes.filter((r) => r.key !== key);
    navigation.reset({ ...state, routes, index: Math.max(0, routes.length - 1) } as Parameters<typeof navigation.reset>[0]);
  }, [empty, key, navigation]);
}
