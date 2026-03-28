import { useState, useEffect, useRef } from 'react';
import {
  StyleSheet, View, Text, TouchableOpacity, FlatList,
  Alert, SafeAreaView, StatusBar, Platform
} from 'react-native';
import { Audio } from 'expo-av';
import * as FileSystem from 'expo-file-system';
import * as Sharing from 'expo-sharing';
import * as MediaLibrary from 'expo-media-library';

const RECORDINGS_DIR = FileSystem.documentDirectory + 'recordings/';

export default function App() {
  const [recording, setRecording] = useState(null);
  const [isRecording, setIsRecording] = useState(false);
  const [recordings, setRecordings] = useState([]);
  const [duration, setDuration] = useState(0);
  const [playingId, setPlayingId] = useState(null);
  const timerRef = useRef(null);
  const soundRef = useRef(null);

  useEffect(() => {
    setupAudio();
    ensureDir();
    loadRecordings();
    return () => {
      if (timerRef.current) clearInterval(timerRef.current);
      if (soundRef.current) soundRef.current.unloadAsync();
    };
  }, []);

  async function setupAudio() {
    await Audio.requestPermissionsAsync();
    await Audio.setAudioModeAsync({
      allowsRecordingIOS: true,
      playsInSilentModeIOS: true,
    });
  }

  async function ensureDir() {
    const info = await FileSystem.getInfoAsync(RECORDINGS_DIR);
    if (!info.exists) await FileSystem.makeDirectoryAsync(RECORDINGS_DIR, { intermediates: true });
  }

  async function loadRecordings() {
    await ensureDir();
    const files = await FileSystem.readDirectoryAsync(RECORDINGS_DIR);
    const recs = files
      .filter(f => f.endsWith('.m4a') || f.endsWith('.mp4'))
      .map(f => ({
        id: f,
        name: f.replace(/\.\w+$/, ''),
        uri: RECORDINGS_DIR + f,
        date: f.split('_').slice(1).join('_').replace(/\.\w+$/, ''),
      }))
      .sort((a, b) => b.name.localeCompare(a.name));
    setRecordings(recs);
  }

  async function startRecording() {
    try {
      const { granted } = await Audio.requestPermissionsAsync();
      if (!granted) {
        Alert.alert('Permission refusée', 'Accès au microphone requis.');
        return;
      }

      const rec = new Audio.Recording();
      await rec.prepareToRecordAsync({
        android: {
          extension: '.m4a',
          outputFormat: Audio.AndroidOutputFormat.MPEG_4,
          audioEncoder: Audio.AndroidAudioEncoder.AAC,
          sampleRate: 44100,
          numberOfChannels: 2,
          bitRate: 128000,
        },
        ios: {
          extension: '.m4a',
          outputFormat: Audio.IOSOutputFormat.MPEG4AAC,
          audioQuality: Audio.IOSAudioQuality.HIGH,
          sampleRate: 44100,
          numberOfChannels: 2,
          bitRate: 128000,
          linearPCMBitDepth: 16,
          linearPCMIsBigEndian: false,
          linearPCMIsFloat: false,
        },
        web: {
          mimeType: 'audio/webm',
          bitsPerSecond: 128000,
        },
      });

      await rec.startAsync();
      setRecording(rec);
      setIsRecording(true);
      setDuration(0);
      timerRef.current = setInterval(() => setDuration(d => d + 1), 1000);
    } catch (e) {
      Alert.alert('Erreur', 'Impossible de démarrer l\'enregistrement : ' + e.message);
    }
  }

  async function stopRecording() {
    if (!recording) return;
    clearInterval(timerRef.current);

    try {
      await recording.stopAndUnloadAsync();
      const uri = recording.getURI();

      const now = new Date();
      const ts = `${now.getFullYear()}${pad(now.getMonth()+1)}${pad(now.getDate())}_${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
      const filename = `reunion_${ts}.m4a`;
      const dest = RECORDINGS_DIR + filename;

      await FileSystem.copyAsync({ from: uri, to: dest });
      setRecording(null);
      setIsRecording(false);
      setDuration(0);
      await loadRecordings();
    } catch (e) {
      Alert.alert('Erreur', 'Impossible de sauvegarder : ' + e.message);
    }
  }

  async function playRecording(item) {
    if (soundRef.current) {
      await soundRef.current.unloadAsync();
      soundRef.current = null;
    }
    if (playingId === item.id) {
      setPlayingId(null);
      return;
    }
    try {
      const { sound } = await Audio.Sound.createAsync(
        { uri: item.uri },
        { shouldPlay: true }
      );
      soundRef.current = sound;
      setPlayingId(item.id);
      sound.setOnPlaybackStatusUpdate(status => {
        if (status.didJustFinish) setPlayingId(null);
      });
    } catch (e) {
      Alert.alert('Erreur', 'Impossible de lire le fichier.');
    }
  }

  async function shareRecording(item) {
    const canShare = await Sharing.isAvailableAsync();
    if (canShare) {
      await Sharing.shareAsync(item.uri, {
        mimeType: 'audio/mp4',
        dialogTitle: 'Partager l\'enregistrement',
        UTI: 'public.audio',
      });
    } else {
      const { status } = await MediaLibrary.requestPermissionsAsync();
      if (status === 'granted') {
        await MediaLibrary.saveToLibraryAsync(item.uri);
        Alert.alert('Sauvegardé', 'Fichier sauvegardé dans la médiathèque.');
      }
    }
  }

  async function deleteRecording(item) {
    Alert.alert(
      'Supprimer',
      `Supprimer "${item.name}" ?`,
      [
        { text: 'Annuler', style: 'cancel' },
        {
          text: 'Supprimer', style: 'destructive',
          onPress: async () => {
            if (playingId === item.id && soundRef.current) {
              await soundRef.current.unloadAsync();
              soundRef.current = null;
              setPlayingId(null);
            }
            await FileSystem.deleteAsync(item.uri);
            await loadRecordings();
          }
        }
      ]
    );
  }

  function formatDuration(secs) {
    const h = Math.floor(secs / 3600);
    const m = Math.floor((secs % 3600) / 60);
    const s = secs % 60;
    if (h > 0) return `${pad(h)}:${pad(m)}:${pad(s)}`;
    return `${pad(m)}:${pad(s)}`;
  }

  function pad(n) { return String(n).padStart(2, '0'); }

  function formatDate(dateStr) {
    if (!dateStr || dateStr.length < 8) return dateStr;
    const y = dateStr.substring(0, 4);
    const mo = dateStr.substring(4, 6);
    const d = dateStr.substring(6, 8);
    const h = dateStr.substring(9, 11);
    const mi = dateStr.substring(11, 13);
    return `${d}/${mo}/${y} à ${h}:${mi}`;
  }

  return (
    <SafeAreaView style={styles.container}>
      <StatusBar barStyle="light-content" backgroundColor="#1a1a2e" />

      <View style={styles.header}>
        <Text style={styles.title}>🎙️ Enregistreur</Text>
        <Text style={styles.subtitle}>Réunions & Mémos</Text>
      </View>

      {/* Bouton principal */}
      <View style={styles.recorderSection}>
        {isRecording && (
          <View style={styles.durationBox}>
            <View style={styles.recDot} />
            <Text style={styles.durationText}>{formatDuration(duration)}</Text>
          </View>
        )}

        <TouchableOpacity
          style={[styles.recordBtn, isRecording && styles.recordBtnActive]}
          onPress={isRecording ? stopRecording : startRecording}
          activeOpacity={0.8}
        >
          <Text style={styles.recordBtnIcon}>{isRecording ? '⏹' : '⏺'}</Text>
          <Text style={styles.recordBtnText}>
            {isRecording ? 'Arrêter' : 'Enregistrer'}
          </Text>
        </TouchableOpacity>

        {isRecording && (
          <Text style={styles.recordingHint}>Enregistrement en cours…</Text>
        )}
      </View>

      {/* Liste des enregistrements */}
      <View style={styles.listSection}>
        <Text style={styles.listTitle}>
          Enregistrements ({recordings.length})
        </Text>
        {recordings.length === 0 ? (
          <View style={styles.emptyBox}>
            <Text style={styles.emptyText}>Aucun enregistrement</Text>
            <Text style={styles.emptyHint}>Appuyez sur ⏺ pour commencer</Text>
          </View>
        ) : (
          <FlatList
            data={recordings}
            keyExtractor={item => item.id}
            renderItem={({ item }) => (
              <View style={styles.recItem}>
                <View style={styles.recInfo}>
                  <Text style={styles.recName} numberOfLines={1}>🎵 {item.name}</Text>
                  <Text style={styles.recDate}>{formatDate(item.date)}</Text>
                </View>
                <View style={styles.recActions}>
                  <TouchableOpacity
                    style={[styles.actionBtn, playingId === item.id && styles.actionBtnActive]}
                    onPress={() => playRecording(item)}
                  >
                    <Text style={styles.actionIcon}>
                      {playingId === item.id ? '⏸' : '▶️'}
                    </Text>
                  </TouchableOpacity>
                  <TouchableOpacity style={styles.actionBtn} onPress={() => shareRecording(item)}>
                    <Text style={styles.actionIcon}>↗️</Text>
                  </TouchableOpacity>
                  <TouchableOpacity style={[styles.actionBtn, styles.deleteBtn]} onPress={() => deleteRecording(item)}>
                    <Text style={styles.actionIcon}>🗑</Text>
                  </TouchableOpacity>
                </View>
              </View>
            )}
          />
        )}
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#1a1a2e',
  },
  header: {
    paddingTop: Platform.OS === 'android' ? 16 : 8,
    paddingBottom: 16,
    alignItems: 'center',
    borderBottomWidth: 1,
    borderBottomColor: '#16213e',
  },
  title: {
    fontSize: 28,
    fontWeight: 'bold',
    color: '#e94560',
  },
  subtitle: {
    fontSize: 13,
    color: '#8892b0',
    marginTop: 2,
  },
  recorderSection: {
    alignItems: 'center',
    paddingVertical: 32,
    paddingHorizontal: 24,
    borderBottomWidth: 1,
    borderBottomColor: '#16213e',
  },
  durationBox: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 20,
    backgroundColor: '#16213e',
    paddingHorizontal: 20,
    paddingVertical: 10,
    borderRadius: 24,
  },
  recDot: {
    width: 10,
    height: 10,
    borderRadius: 5,
    backgroundColor: '#e94560',
    marginRight: 10,
  },
  durationText: {
    fontSize: 28,
    fontWeight: '700',
    color: '#ccd6f6',
    fontVariant: ['tabular-nums'],
  },
  recordBtn: {
    width: 140,
    height: 140,
    borderRadius: 70,
    backgroundColor: '#e94560',
    alignItems: 'center',
    justifyContent: 'center',
    elevation: 8,
    shadowColor: '#e94560',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.4,
    shadowRadius: 12,
  },
  recordBtnActive: {
    backgroundColor: '#16213e',
    borderWidth: 3,
    borderColor: '#e94560',
  },
  recordBtnIcon: {
    fontSize: 40,
    marginBottom: 4,
  },
  recordBtnText: {
    color: '#fff',
    fontSize: 14,
    fontWeight: '600',
  },
  recordingHint: {
    marginTop: 16,
    color: '#e94560',
    fontSize: 13,
  },
  listSection: {
    flex: 1,
    paddingHorizontal: 16,
    paddingTop: 16,
  },
  listTitle: {
    fontSize: 16,
    fontWeight: '600',
    color: '#ccd6f6',
    marginBottom: 12,
  },
  emptyBox: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingBottom: 60,
  },
  emptyText: {
    color: '#8892b0',
    fontSize: 16,
  },
  emptyHint: {
    color: '#495670',
    fontSize: 13,
    marginTop: 6,
  },
  recItem: {
    backgroundColor: '#16213e',
    borderRadius: 12,
    padding: 14,
    marginBottom: 10,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  recInfo: {
    flex: 1,
    marginRight: 8,
  },
  recName: {
    color: '#ccd6f6',
    fontSize: 14,
    fontWeight: '500',
  },
  recDate: {
    color: '#8892b0',
    fontSize: 11,
    marginTop: 3,
  },
  recActions: {
    flexDirection: 'row',
    gap: 6,
  },
  actionBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: '#0f3460',
    alignItems: 'center',
    justifyContent: 'center',
  },
  actionBtnActive: {
    backgroundColor: '#e94560',
  },
  deleteBtn: {
    backgroundColor: '#2d1b2e',
  },
  actionIcon: {
    fontSize: 16,
  },
});
