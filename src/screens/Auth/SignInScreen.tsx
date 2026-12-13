import { zodResolver } from '@hookform/resolvers/zod';
import { useState } from 'react';
import { Controller, useForm } from 'react-hook-form';
import {
  Alert,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { signInParent } from '@/api/auth';
import { Button, Input } from '@/components/ui';
import type { AuthStackScreenProps } from '@/navigation/types';
import {
  signInSchema,
  type SignInFormOutput,
  type SignInFormValues,
} from '@/screens/Auth/schemas';
import { colors, fontFamilies, fontSizes, radius, spacing } from '@/theme';
import { errorMessage } from '@/utils/error';

type Props = AuthStackScreenProps<'SignIn'>;

export default function SignInScreen({ navigation }: Props) {
  const [submitError, setSubmitError] = useState<string | null>(null);

  const { control, handleSubmit, formState } = useForm<
    SignInFormValues,
    unknown,
    SignInFormOutput
  >({
    resolver: zodResolver(signInSchema),
    mode: 'onBlur',
    reValidateMode: 'onChange',
    defaultValues: { email: '', password: '' },
  });

  const onSubmit = handleSubmit(async (values) => {
    setSubmitError(null);
    try {
      await signInParent(values.email, values.password);
    } catch (err) {
      const msg = errorMessage(err);
      setSubmitError(msg);
      if (Platform.OS !== 'web') {
        Alert.alert('Sign-in failed', msg);
      }
    }
  });

  const submitting = formState.isSubmitting;

  return (
    <SafeAreaView style={styles.safe} edges={['top', 'bottom']}>
      <KeyboardAvoidingView
        style={styles.flex}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <ScrollView contentContainerStyle={styles.container} keyboardShouldPersistTaps="handled">
          <Text style={styles.brand}>CLUBHOUSE</Text>
          <Text style={styles.title}>Welcome back</Text>

          <Controller
            control={control}
            name="email"
            render={({ field, fieldState }) => (
              <Input
                label="Email"
                value={field.value}
                onChangeText={field.onChange}
                onBlur={field.onBlur}
                autoCapitalize="none"
                keyboardType="email-address"
                autoComplete="email"
                textContentType="emailAddress"
                required
                error={fieldState.error?.message}
              />
            )}
          />
          <Controller
            control={control}
            name="password"
            render={({ field, fieldState }) => (
              <Input
                label="Password"
                value={field.value}
                onChangeText={field.onChange}
                onBlur={field.onBlur}
                onSubmitEditing={onSubmit}
                returnKeyType="go"
                secureTextEntry
                autoCapitalize="none"
                autoComplete="password"
                textContentType="password"
                required
                error={fieldState.error?.message}
              />
            )}
          />

          {submitError ? (
            <View style={styles.errorBanner} accessibilityRole="alert" testID="signin-error">
              <Text style={styles.errorBannerText}>{submitError}</Text>
            </View>
          ) : null}

          <Button
            label="Sign in"
            onPress={onSubmit}
            loading={submitting}
            disabled={submitting}
            testID="signin-submit"
          />

          <View style={styles.linkWrap}>
            <Button
              label="New here? Create an account"
              onPress={() => navigation.navigate('SignUp')}
              variant="tertiary"
              disabled={submitting}
              testID="signin-go-to-signup"
            />
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.darkest },
  flex: { flex: 1 },
  container: { padding: spacing['4xl'], paddingBottom: spacing['6xl'] },
  brand: {
    color: colors.gold,
    fontFamily: fontFamilies.oswaldBold,
    fontSize: fontSizes['4xl'],
    textAlign: 'center',
    marginBottom: spacing['4xl'],
  },
  title: {
    color: colors.textOnDark,
    fontFamily: fontFamilies.interBold,
    fontSize: fontSizes['2xl'],
    marginBottom: spacing['4xl'],
  },
  linkWrap: {
    marginTop: spacing['3xl'],
  },
  errorBanner: {
    borderWidth: 1,
    borderColor: colors.danger,
    backgroundColor: colors.darker,
    borderRadius: radius.lg,
    paddingVertical: spacing.xl,
    paddingHorizontal: spacing['2xl'],
    marginBottom: spacing['2xl'],
  },
  errorBannerText: {
    color: colors.danger,
    fontFamily: fontFamilies.interMedium,
    fontSize: fontSizes.sm,
  },
});
