import React, { useRef } from 'react'
import { Canvas, useFrame } from '@react-three/fiber'
import { PerspectiveCamera, Grid, Edges, Float } from '@react-three/drei'
import * as THREE from 'three'

/* ===================== ORIGINAL 3D BLUEPRINT CORE ===================== */
const BlueprintCore = ({ scroll }: { scroll: any }) => {
  const meshRef = useRef<THREE.Mesh>(null!)
  const groupRef = useRef<THREE.Group>(null!)

  useFrame((state) => {
    const mesh = meshRef.current as any
    const group = groupRef.current as any
    if (!mesh || !group) return

    const s = scroll.get()

    // Original rotation logic linked to scroll
    mesh.rotation.y += 0.005 + s * 0.05
    mesh.rotation.x += 0.003

    // Dynamic Zoom based on scroll
    const zoom = 1 + s * 2.5
    group.scale.set(zoom, zoom, zoom)
    group.position.y = Math.sin(state.clock.elapsedTime) * 0.1
  })

  return (
    <group ref={groupRef} position={[0, 0, -5]}>
      <Float speed={1.5} rotationIntensity={0.5} floatIntensity={0.5}>
        <mesh ref={meshRef}>
          <icosahedronGeometry args={[2, 1]} />
          <meshStandardMaterial
            color="#00f0ff"
            wireframe
            transparent
            opacity={0.3}
            emissive="#0044ff"
            emissiveIntensity={4}
          />
          <Edges color="#00f0ff" />
        </mesh>
      </Float>

      {/* Orbital Ring */}
      <mesh rotation={[Math.PI / 2, 0, 0]}>
        <torusGeometry args={[3.8, 0.01, 16, 100]} />
        <meshBasicMaterial color="#7000ff" transparent opacity={0.2} />
      </mesh>
    </group>
  )
}

/** Decorative 3D background of the landing page. */
export default function LandingScene({ scroll }: { scroll: any }) {
  return (
    <Canvas>
      <PerspectiveCamera makeDefault position={[0, 0, 10]} />
      <ambientLight intensity={0.5} />
      <pointLight position={[10, 10, 10]} intensity={2.5} />
      <Grid
        infiniteGrid
        fadeDistance={50}
        position={[0, -2, 0]}
        cellColor="#0044ff"
        sectionColor="#00f0ff"
      />
      <BlueprintCore scroll={scroll} />
    </Canvas>
  )
}
