import { useMemo } from 'react';
import { Tabs } from 'expo-router';
import { Play, Settings, Workflow } from 'lucide-react-native';
import { StyleSheet } from 'react-native';
import { useTheme } from '../../src/theme-context';

export default function TabsLayout() {
  const { colors } = useTheme();
  const styles = useMemo(() => createStyles(colors), [colors]);
  return (
    <Tabs
      screenOptions={{
        headerShown: false,
        tabBarActiveTintColor: colors.text,
        tabBarInactiveTintColor: colors.muted,
        tabBarStyle: styles.tabBar,
        tabBarLabelStyle: styles.tabLabel,
        sceneStyle: { backgroundColor: colors.bg },
      }}
    >
      <Tabs.Screen
        name="index"
        options={{
          title: 'Runs',
          tabBarButtonTestID: 'tab-runs',
          tabBarIcon: ({ color }) => <Play size={20} color={color} />,
        }}
      />
      <Tabs.Screen
        name="workflows"
        options={{
          title: 'Workflows',
          tabBarButtonTestID: 'tab-workflows',
          tabBarIcon: ({ color }) => <Workflow size={20} color={color} />,
        }}
      />
      <Tabs.Screen
        name="settings"
        options={{
          title: 'Settings',
          tabBarButtonTestID: 'tab-settings',
          tabBarIcon: ({ color }) => <Settings size={20} color={color} />,
        }}
      />
    </Tabs>
  );
}

function createStyles(colors: ReturnType<typeof useTheme>['colors']) {
  return StyleSheet.create({
    tabBar: {
      backgroundColor: colors.surface,
      borderTopColor: colors.border,
      borderTopWidth: StyleSheet.hairlineWidth,
    },
    tabLabel: { fontSize: 11, fontWeight: '500' },
  });
}
