import Ionicons from '@expo/vector-icons/Ionicons';
import { useQuery } from '@tanstack/react-query';
import { Image } from 'expo-image';
import { router } from 'expo-router';
import { type ReactNode, useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, Text, View } from 'react-native';
import { withUniwind } from 'uniwind';
import { LargeTitle } from '@/components/LargeTitle';
import { SearchField } from '@/components/SearchField';
import { useThemeColor } from '@/components/theme';
import { openSubscription, subscribeTo } from '@/subscriptions/actions';
import { type ChannelResult, looksLikeLink, type PodcastResult } from '@/subscriptions/channelResults';
import { searchChannels, searchPodcasts } from '@/subscriptions/search';
import { type Subscription, useSubscriptions } from '@/subscriptions/store';

const StyledImage = withUniwind(Image);

/** Canales que se ven de entrada; el resto con «Ver más canales» (así los podcasts no quedan muy abajo). */
const FIRST_CHANNELS = 6;

function useDebounced<T>(value: T, ms: number): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setDebounced(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return debounced;
}

/**
 * Nueva suscripción: se escribe el nombre («Farid Dieck», «la cotorrisa») y salen los canales de YouTube y los
 * podcasts que se llaman así, para elegir cuál seguir. También se puede pegar un enlace como antes.
 */
export default function NuevaSuscripcionScreen() {
  const [text, setText] = useState('');
  const link = looksLikeLink(text);
  const query = useDebounced(link ? '' : text.trim(), 400);
  // «Ver más canales» vale para la búsqueda en la que se tocó.
  const [expandedFor, setExpandedFor] = useState<string | null>(null);
  const allChannels = expandedFor === query;
  const subs = useSubscriptions();
  const muted = useThemeColor('muted');

  const channels = useQuery({
    queryKey: ['subscription-search', 'channels', query],
    queryFn: ({ signal }) => searchChannels(query, signal),
    enabled: query.length >= 2,
    staleTime: 5 * 60_000,
  });
  const podcasts = useQuery({
    queryKey: ['subscription-search', 'podcasts', query],
    queryFn: ({ signal }) => searchPodcasts(query, signal),
    enabled: query.length >= 2,
    staleTime: 5 * 60_000,
  });

  const searching = query.length >= 2;
  const loading = searching && (channels.isPending || podcasts.isPending) && !channels.data?.length && !podcasts.data?.length;
  const failed = searching && channels.isError && podcasts.isError;
  const nothing = searching && !loading && !failed && !channels.data?.length && !podcasts.data?.length;

  return (
    <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ paddingBottom: 32 }}>
      <LargeTitle title="Nueva suscripción" back />
      <SearchField value={text} onChangeText={setText} placeholder="Nombre del canal o podcast, o un enlace" autoFocus />

      {link ? (
        <View className="mt-4">
          <LinkRow input={text.trim()} />
        </View>
      ) : !searching ? (
        <Text className="text-muted text-sm mx-6 mt-4">
          Escribe el nombre de un canal de YouTube o de un podcast y elige el que quieras seguir. También puedes pegar el
          enlace del canal, de uno de sus videos o el RSS del podcast.
        </Text>
      ) : loading ? (
        <ActivityIndicator color={muted} style={{ marginTop: 32 }} />
      ) : failed ? (
        <Message icon="cloud-offline-outline" text="No se pudo buscar. Revisa tu conexión." onRetry={() => void Promise.all([channels.refetch(), podcasts.refetch()])} />
      ) : nothing ? (
        <Message icon="search" text={`Nada se llama «${query}». Prueba con otro nombre o pega el enlace.`} />
      ) : (
        <>
          {!!channels.data?.length && (
            <Section title="Canales de YouTube">
              {(allChannels ? channels.data : channels.data.slice(0, FIRST_CHANNELS)).map((c) => (
                <ChannelRow key={c.channelId} channel={c} existing={subs.find((s) => s.id === `yt:${c.channelId}`)} />
              ))}
              {!allChannels && channels.data.length > FIRST_CHANNELS && (
                <Pressable onPress={() => setExpandedFor(query)} hitSlop={8} className="mx-5 mt-3 active:opacity-50">
                  <Text className="text-accent text-base">Ver más canales</Text>
                </Pressable>
              )}
            </Section>
          )}
          {!!podcasts.data?.length && (
            <Section title="Podcasts">
              {podcasts.data.map((p) => (
                <PodcastRow key={p.feedUrl} podcast={p} existing={subs.find((s) => s.id === `rss:${p.feedUrl}`)} />
              ))}
            </Section>
          )}
        </>
      )}
    </ScrollView>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <View className="mt-6">
      <Text className="text-foreground text-xl font-bold mx-5 mb-1">{title}</Text>
      {children}
    </View>
  );
}

function Message({ icon, text, onRetry }: { icon: keyof typeof Ionicons.glyphMap; text: string; onRetry?: () => void }) {
  const muted = useThemeColor('muted');
  return (
    <View className="items-center mx-8 mt-10">
      <Ionicons name={icon} size={36} color={muted} />
      <Text className="text-muted text-base text-center mt-3">{text}</Text>
      {onRetry && (
        <Pressable onPress={onRetry} hitSlop={10} className="mt-3 active:opacity-50">
          <Text className="text-accent text-base">Reintentar</Text>
        </Pressable>
      )}
    </View>
  );
}

/** Suscribirse (o abrir la suscripción si ya existe); el botón muestra el estado. */
function useFollow(input: string, existing: Subscription | undefined) {
  const [busy, setBusy] = useState(false);
  async function follow() {
    if (existing) return openSubscription(existing);
    if (busy) return;
    setBusy(true);
    try {
      await subscribeTo(input);
    } finally {
      setBusy(false);
    }
  }
  return { busy, follow };
}

function FollowButton({ busy, following, onPress, label }: { busy: boolean; following: boolean; onPress: () => void; label: string }) {
  const accent = useThemeColor('accent');
  if (following) {
    return (
      <Pressable onPress={onPress} hitSlop={8} accessibilityLabel={`Abrir ${label}`} className="flex-row items-center gap-1 px-3 py-1.5 rounded-full bg-card active:opacity-50">
        <Ionicons name="checkmark" size={16} color={accent} />
        <Text className="text-accent text-sm font-semibold">Siguiendo</Text>
      </Pressable>
    );
  }
  return (
    <Pressable
      onPress={onPress}
      disabled={busy}
      hitSlop={8}
      accessibilityLabel={`Suscribirme a ${label}`}
      style={{ backgroundColor: accent }}
      className="min-w-20 items-center px-3 py-1.5 rounded-full active:opacity-70"
    >
      {busy ? <ActivityIndicator size="small" color="white" /> : <Text className="text-white text-sm font-semibold">Suscribirme</Text>}
    </Pressable>
  );
}

function ResultRow({
  image,
  round,
  icon,
  title,
  verified,
  detail,
  button,
  onPress,
}: {
  image: string | null;
  round: boolean;
  icon: keyof typeof Ionicons.glyphMap;
  title: string;
  verified?: boolean;
  detail: string;
  button: ReactNode;
  onPress: () => void;
}) {
  const muted = useThemeColor('muted');
  return (
    <Pressable onPress={onPress} className="flex-row items-center px-5 active:bg-card">
      <View className={`w-14 h-14 bg-card overflow-hidden items-center justify-center ${round ? 'rounded-full' : 'rounded-lg'}`}>
        <Ionicons name={icon} size={22} color={muted} />
        {image && <StyledImage source={{ uri: image }} contentFit="cover" cachePolicy="disk" className="absolute inset-0" />}
      </View>
      <View className="flex-1 flex-row items-center ml-3 py-3 border-b border-separator">
        <View className="flex-1 mr-2">
          <View className="flex-row items-center">
            <Text className="text-foreground text-base shrink" numberOfLines={1}>{title}</Text>
            {verified && <Ionicons name="checkmark-circle" size={14} color={muted} style={{ marginLeft: 4 }} accessibilityLabel="Verificado" />}
          </View>
          {!!detail && <Text className="text-muted text-sm" numberOfLines={1}>{detail}</Text>}
        </View>
        {button}
      </View>
    </Pressable>
  );
}

function ChannelRow({ channel, existing }: { channel: ChannelResult; existing: Subscription | undefined }) {
  const { busy, follow } = useFollow(`https://www.youtube.com/channel/${channel.channelId}`, existing);
  return (
    <ResultRow
      image={channel.image}
      round
      icon="logo-youtube"
      title={channel.title}
      verified={channel.verified}
      detail={[channel.subscribers, channel.handle].filter(Boolean).join(' · ')}
      onPress={follow}
      button={<FollowButton busy={busy} following={!!existing} onPress={follow} label={channel.title} />}
    />
  );
}

function PodcastRow({ podcast, existing }: { podcast: PodcastResult; existing: Subscription | undefined }) {
  const { busy, follow } = useFollow(podcast.feedUrl, existing);
  return (
    <ResultRow
      image={podcast.image}
      round={false}
      icon="mic"
      title={podcast.title}
      detail={['Podcast', podcast.author].filter(Boolean).join(' · ')}
      onPress={follow}
      button={<FollowButton busy={busy} following={!!existing} onPress={follow} label={podcast.title} />}
    />
  );
}

/** Lo escrito es un enlace: se sigue directamente, como antes. */
function LinkRow({ input }: { input: string }) {
  const [busy, setBusy] = useState(false);
  async function follow() {
    if (busy) return;
    setBusy(true);
    try {
      const sub = await subscribeTo(input);
      if (sub) router.replace({ pathname: '/biblioteca/suscripciones/[id]', params: { id: sub.id } });
    } finally {
      setBusy(false);
    }
  }
  return (
    <ResultRow
      image={null}
      round={false}
      icon="link"
      title="Suscribirme a este enlace"
      detail={input}
      onPress={follow}
      button={<FollowButton busy={busy} following={false} onPress={follow} label="este enlace" />}
    />
  );
}
